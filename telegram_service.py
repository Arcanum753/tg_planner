import asyncio
import os
import shutil
import time

from telethon import functions, utils
from telethon.errors import (
    ChatAdminRequiredError,
    ChatWriteForbiddenError,
    FloodWaitError,
    MessageIdInvalidError,
    ScheduleDateInvalidError,
    ScheduleTooMuchError,
    UserBannedInChannelError,
)
from telethon.tl.types import (
    Channel,
    Chat,
    MessageEntityBold,
    MessageEntityCode,
    MessageEntityItalic,
    MessageEntityPre,
    MessageEntitySpoiler,
    MessageEntityStrike,
    MessageEntityTextUrl,
    MessageEntityUnderline,
    User,
)

from account_manager import ServiceError, flood_message
from markdown_parser import entities_to_markdown, parse_markdown

MAX_FILES = 10
MAX_SCHEDULE_DAYS = 365
SUMMARY_TTL = 120
SUMMARY_CONCURRENCY = 4

VISUAL_EXTENSIONS = {
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp",
    ".mp4", ".mov", ".avi", ".mkv", ".webm",
}

ENTITY_CLASSES = {
    "bold": MessageEntityBold,
    "italic": MessageEntityItalic,
    "underline": MessageEntityUnderline,
    "strike": MessageEntityStrike,
    "spoiler": MessageEntitySpoiler,
    "code": MessageEntityCode,
    "pre": MessageEntityPre,
}

ENTITY_NAMES = {
    "MessageEntityBold": "bold",
    "MessageEntityItalic": "italic",
    "MessageEntityUnderline": "underline",
    "MessageEntityStrike": "strike",
    "MessageEntitySpoiler": "spoiler",
    "MessageEntityCode": "code",
    "MessageEntityPre": "pre",
    "MessageEntityTextUrl": "text_link",
}


def entity_to_dict(entity):
    kind = ENTITY_NAMES.get(type(entity).__name__)
    if kind is None:
        return None
    result = {"type": kind, "offset": entity.offset, "length": entity.length}
    if kind == "text_link":
        result["url"] = entity.url
    return result


def dict_to_entity(data):
    if data["type"] == "text_link":
        return MessageEntityTextUrl(data["offset"], data["length"], data["url"])
    return ENTITY_CLASSES[data["type"]](data["offset"], data["length"])


def is_visual(path):
    return os.path.splitext(path)[1].lower() in VISUAL_EXTENSIONS


def created_ids(results):
    ids = []
    for result in results:
        if isinstance(result, (list, tuple)):
            ids.extend(message.id for message in result)
        else:
            ids.append(result.id)
    return ids


def summarize_messages(messages):
    groups = set()
    nearest = None
    for message in messages:
        if type(message).__name__ == "MessageEmpty":
            continue
        groups.add(("g", message.grouped_id) if message.grouped_id else ("m", message.id))
        stamp = int(message.date.timestamp())
        if nearest is None or stamp < nearest:
            nearest = stamp
    return len(groups), nearest


def friendly_message(exc):
    if isinstance(exc, FloodWaitError):
        return flood_message(exc.seconds)
    if isinstance(exc, ScheduleTooMuchError):
        return "Достигнут лимит Telegram: не более 100 отложенных постов в чате"
    if isinstance(exc, ScheduleDateInvalidError):
        return "Недопустимое время планирования: время должно быть в будущем и не далее 365 дней"
    if isinstance(exc, ChatAdminRequiredError):
        return "Недостаточно прав: отложенные посты доступны только создателю или админу с правом публикации"
    if isinstance(exc, ChatWriteForbiddenError):
        return "В этом чате запрещена отправка сообщений"
    if isinstance(exc, UserBannedInChannelError):
        return "Аккаунт заблокирован в этом канале"
    if isinstance(exc, MessageIdInvalidError):
        return "Пост не найден: возможно, он уже отправлен или удалён"
    return str(exc) or "Неизвестная ошибка Telegram"


def validate_timestamp(timestamp):
    now = int(time.time())
    if timestamp <= now:
        raise ServiceError("Время отправки должно быть в будущем")
    if timestamp > now + MAX_SCHEDULE_DAYS * 86400:
        raise ServiceError("Планировать можно не более чем на 365 дней вперёд")


class TelegramService:
    def __init__(self, manager, thumbs_dir):
        self.manager = manager
        self.thumbs_dir = thumbs_dir
        self.dialogs_cache = {}
        self.summary_cache = {}

    def _call(self, coro, timeout=180):
        try:
            return self.manager.run(coro, timeout)
        except ServiceError:
            raise
        except FloodWaitError as exc:
            raise ServiceError(flood_message(exc.seconds), exc.seconds)
        except Exception as exc:
            raise ServiceError(friendly_message(exc))

    def get_dialogs(self, account_id, refresh=False):
        if not refresh and account_id in self.dialogs_cache:
            return self.dialogs_cache[account_id]
        dialogs = self._call(self._get_dialogs(account_id), timeout=300)
        self.dialogs_cache[account_id] = dialogs
        return dialogs

    async def _get_dialogs(self, account_id):
        client = self.manager.get_client(account_id)
        me = await client.get_me()
        result = []
        async for dialog in client.iter_dialogs():
            kind, can_schedule = self._classify(dialog.entity, me)
            result.append({
                "id": utils.get_peer_id(dialog.entity),
                "title": dialog.title or dialog.name or "Без названия",
                "type": kind,
                "can_schedule": can_schedule,
            })
        return result

    def _classify(self, entity, me):
        if isinstance(entity, User):
            if entity.id == me.id:
                return "saved", True
            if entity.bot:
                return "bot", False
            return "private", False
        if isinstance(entity, Chat):
            return "group", False
        if isinstance(entity, Channel):
            kind = "channel" if entity.broadcast else "supergroup"
            if entity.creator:
                return kind, True
            rights = entity.admin_rights
            if rights and rights.post_messages:
                return kind, True
            return kind, False
        return "unknown", False

    def get_scheduled(self, account_id, chat_id):
        return self._call(self._get_scheduled(account_id, chat_id), timeout=600)

    async def _get_scheduled(self, account_id, chat_id):
        client = self.manager.get_client(account_id)
        peer = await client.get_input_entity(chat_id)
        history = await client(functions.messages.GetScheduledHistoryRequest(peer=peer, hash=0))
        posts = []
        prefix = f"{account_id}_{abs(chat_id)}_"
        keep = set()
        for message in history.messages:
            if type(message).__name__ == "MessageEmpty":
                continue
            entities = [entity_to_dict(entity) for entity in (message.entities or [])]
            entities = [entity for entity in entities if entity]
            thumb = await self._ensure_thumb(client, prefix, message)
            if thumb:
                keep.add(os.path.basename(thumb))
            posts.append({
                "id": message.id,
                "timestamp": int(message.date.timestamp()),
                "text": entities_to_markdown(message.message or "", entities),
                "has_media": bool(message.media),
                "media_type": type(message.media).__name__ if message.media else None,
                "grouped_id": message.grouped_id,
                "silent": bool(message.silent),
                "thumb": thumb,
            })
        self._cleanup_thumbs(prefix, keep)
        posts.sort(key=lambda post: (post["timestamp"], post["id"]))
        return posts

    def get_scheduled_summary(self, account_id, refresh=False, chat_id=None):
        cached = self.summary_cache.get(account_id)
        fresh = cached and time.time() - cached["fetched"] <= SUMMARY_TTL
        if chat_id is not None:
            if not refresh and fresh:
                items = [item for item in cached["items"] if item["chat_id"] == chat_id]
                if items:
                    return items
            return self._call(self._collect_chat_summary(account_id, chat_id), timeout=180)
        if not refresh and fresh:
            return cached["items"]
        return self._call(self._collect_summary(account_id), timeout=600)

    async def _collect_summary(self, account_id):
        client = self.manager.get_client(account_id)
        dialogs = self.dialogs_cache.get(account_id)
        if dialogs is None:
            dialogs = await self._get_dialogs(account_id)
            self.dialogs_cache[account_id] = dialogs
        chats = [chat for chat in dialogs if chat["can_schedule"]]
        semaphore = asyncio.Semaphore(SUMMARY_CONCURRENCY)

        async def collect(chat):
            async with semaphore:
                peer = await client.get_input_entity(chat["id"])
                history = await client(functions.messages.GetScheduledHistoryRequest(peer=peer, hash=0))
                count, nearest = summarize_messages(history.messages)
                return {"chat_id": chat["id"], "count": count, "nearest": nearest}

        results = await asyncio.gather(*(collect(chat) for chat in chats), return_exceptions=True)
        items = [item for item in results if not isinstance(item, BaseException)]
        self.summary_cache[account_id] = {"fetched": time.time(), "items": items}
        return items

    async def _collect_chat_summary(self, account_id, chat_id):
        client = self.manager.get_client(account_id)
        peer = await client.get_input_entity(chat_id)
        history = await client(functions.messages.GetScheduledHistoryRequest(peer=peer, hash=0))
        count, nearest = summarize_messages(history.messages)
        return [{"chat_id": chat_id, "count": count, "nearest": nearest}]

    async def _ensure_thumb(self, client, prefix, message):
        media = message.media
        if media is None:
            return None
        name = f"{prefix}{message.id}.jpg"
        path = os.path.join(self.thumbs_dir, name)
        if os.path.exists(path) and os.path.getsize(path) > 0:
            return "/static/thumbs/" + name
        kind = type(media).__name__
        if kind == "MessageMediaPhoto":
            attempts = [{"thumb": -1}, {}]
        elif kind == "MessageMediaDocument":
            mime = getattr(media.document, "mime_type", "") or ""
            if mime.startswith("image/"):
                attempts = [{"thumb": -1}, {}]
            elif mime.startswith("video/"):
                attempts = [{"thumb": -1}]
            else:
                return None
        else:
            return None
        for kwargs in attempts:
            try:
                await client.download_media(message, file=path, **kwargs)
            except Exception:
                continue
            if os.path.exists(path) and os.path.getsize(path) > 0:
                return "/static/thumbs/" + name
        return None

    def _cleanup_thumbs(self, prefix, keep):
        try:
            names = os.listdir(self.thumbs_dir)
        except OSError:
            return
        for name in names:
            if name.startswith(prefix) and name not in keep:
                try:
                    os.remove(os.path.join(self.thumbs_dir, name))
                except OSError:
                    pass

    def create_post(self, account_id, chat_id, text, timestamp, silent, files, upload_dir):
        if len(files) > MAX_FILES:
            raise ServiceError("Не более 10 файлов на сообщение")
        validate_timestamp(timestamp)
        try:
            return self._call(
                self._create_post(account_id, chat_id, text, timestamp, silent, files),
                timeout=1800,
            )
        finally:
            self.summary_cache.pop(account_id, None)
            if upload_dir and os.path.isdir(upload_dir):
                shutil.rmtree(upload_dir, ignore_errors=True)

    async def _create_post(self, account_id, chat_id, text, timestamp, silent, files):
        client = self.manager.get_client(account_id)
        peer = await client.get_input_entity(chat_id)
        plain, entities = parse_markdown(text)
        formatting = [dict_to_entity(entity) for entity in entities] or None
        visual = [path for path in files if is_visual(path)]
        documents = [path for path in files if not is_visual(path)]
        sent = []
        if visual:
            payload = visual if len(visual) > 1 else visual[0]
            sent.append(await client.send_file(
                peer, payload, caption=plain, formatting_entities=formatting,
                schedule=timestamp, silent=silent,
            ))
        if documents:
            payload = documents if len(documents) > 1 else documents[0]
            caption = "" if visual else plain
            entities_for_docs = None if visual else formatting
            sent.append(await client.send_file(
                peer, payload, caption=caption, formatting_entities=entities_for_docs,
                schedule=timestamp, silent=silent, force_document=True,
            ))
        if not files:
            if not plain.strip():
                raise ServiceError("Пустой пост: добавьте текст или файлы")
            sent.append(await client.send_message(
                peer, plain, formatting_entities=formatting,
                schedule=timestamp, silent=silent, link_preview=False,
            ))
        return {"created": created_ids(sent)}

    def edit_post(self, account_id, chat_id, message_id, text, timestamp):
        validate_timestamp(timestamp)
        try:
            return self._call(self._edit_post(account_id, chat_id, message_id, text, timestamp))
        finally:
            self.summary_cache.pop(account_id, None)

    async def _edit_post(self, account_id, chat_id, message_id, text, timestamp):
        client = self.manager.get_client(account_id)
        peer = await client.get_input_entity(chat_id)
        plain, entities = parse_markdown(text)
        await client(functions.messages.EditMessageRequest(
            peer=peer, id=message_id, message=plain,
            entities=[dict_to_entity(entity) for entity in entities] or None,
            schedule_date=timestamp, no_webpage=True,
        ))
        return {"edited": message_id}

    def delete_post(self, account_id, chat_id, message_id):
        try:
            return self._call(self._delete_post(account_id, chat_id, message_id))
        finally:
            self.summary_cache.pop(account_id, None)

    async def _delete_post(self, account_id, chat_id, message_id):
        client = self.manager.get_client(account_id)
        peer = await client.get_input_entity(chat_id)
        await client(functions.messages.DeleteScheduledMessagesRequest(peer=peer, id=[message_id]))
        return {"deleted": message_id}

    def send_now(self, account_id, chat_id, message_id):
        try:
            return self._call(self._send_now(account_id, chat_id, message_id))
        finally:
            self.summary_cache.pop(account_id, None)

    async def _send_now(self, account_id, chat_id, message_id):
        client = self.manager.get_client(account_id)
        peer = await client.get_input_entity(chat_id)
        await client(functions.messages.SendScheduledMessagesRequest(peer=peer, id=[message_id]))
        return {"sent": message_id}

    def reschedule(self, account_id, chat_id, message_id, timestamp):
        validate_timestamp(timestamp)
        try:
            return self._call(self._reschedule(account_id, chat_id, message_id, timestamp))
        finally:
            self.summary_cache.pop(account_id, None)

    async def _reschedule(self, account_id, chat_id, message_id, timestamp):
        client = self.manager.get_client(account_id)
        peer = await client.get_input_entity(chat_id)
        await client(functions.messages.EditMessageRequest(peer=peer, id=message_id, schedule_date=timestamp))
        return {"rescheduled": message_id}
