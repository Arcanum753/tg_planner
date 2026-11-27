import asyncio
import os
import re
import threading

from telethon import TelegramClient
from telethon.errors import (
    ApiIdInvalidError,
    FloodWaitError,
    PasswordHashInvalidError,
    PhoneCodeExpiredError,
    PhoneCodeInvalidError,
    PhoneNumberInvalidError,
    SessionPasswordNeededError,
)


class ServiceError(Exception):
    def __init__(self, message, flood_wait=None):
        super().__init__(message)
        self.message = message
        self.flood_wait = flood_wait


def normalize_phone(phone):
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) < 8 or len(digits) > 15:
        raise ServiceError("Некорректный номер телефона")
    return "+" + digits


def flood_message(seconds):
    return f"Слишком много запросов. Подождите {seconds} сек и повторите"


class AccountManager:
    def __init__(self, api_id, api_hash, sessions_dir, avatars_dir):
        self.api_id = api_id
        self.api_hash = api_hash
        self.sessions_dir = sessions_dir
        self.avatars_dir = avatars_dir
        self.loop = None
        self.clients = {}
        self.info = {}
        self.code_hashes = {}

    @property
    def configured(self):
        return bool(self.api_id and self.api_hash)

    def configure(self, api_id, api_hash):
        self.api_id = api_id
        self.api_hash = api_hash
        if self.loop is None:
            self.start()

    def start(self):
        if not self.configured:
            return
        ready = threading.Event()
        thread = threading.Thread(target=self._run_loop, args=(ready,), daemon=True)
        thread.start()
        ready.wait(10)
        self.run(self._scan_sessions(), timeout=180)

    def _run_loop(self, ready):
        self.loop = asyncio.new_event_loop()
        asyncio.set_event_loop(self.loop)
        ready.set()
        self.loop.run_forever()

    def run(self, coro, timeout=180):
        if self.loop is None:
            raise ServiceError("Telegram не настроен: укажите API_ID и API_HASH в окне авторизации или в настройках")
        return asyncio.run_coroutine_threadsafe(coro, self.loop).result(timeout)

    async def _scan_sessions(self):
        for name in sorted(os.listdir(self.sessions_dir)):
            if not name.endswith(".session"):
                continue
            account_id = name[: -len(".session")]
            client = TelegramClient(os.path.join(self.sessions_dir, account_id), self.api_id, self.api_hash)
            authorized = False
            try:
                await client.connect()
                authorized = await client.is_user_authorized()
            except Exception:
                authorized = False
            self.clients[account_id] = client
            if authorized:
                try:
                    await self._load_info(account_id, client)
                except Exception:
                    self.info[account_id] = self._placeholder(account_id, True)
            else:
                self.info[account_id] = self._placeholder(account_id, False)

    def _placeholder(self, account_id, authorized):
        return {
            "id": account_id,
            "phone": "+" + account_id,
            "name": "+" + account_id,
            "avatar": None,
            "authorized": authorized,
        }

    async def _load_info(self, account_id, client):
        me = await client.get_me()
        name = " ".join(part for part in [me.first_name, me.last_name] if part)
        phone = "+" + (me.phone or account_id)
        if not name:
            name = phone
        avatar = None
        avatar_path = os.path.join(self.avatars_dir, account_id + ".jpg")
        if os.path.exists(avatar_path):
            avatar = "/static/avatars/" + account_id + ".jpg"
        elif me.photo:
            try:
                downloaded = await client.download_profile_photo(me, file=avatar_path)
                if downloaded:
                    avatar = "/static/avatars/" + account_id + ".jpg"
            except Exception:
                avatar = None
        self.info[account_id] = {
            "id": account_id,
            "phone": phone,
            "name": name,
            "avatar": avatar,
            "authorized": True,
        }

    def get_client(self, account_id):
        client = self.clients.get(account_id)
        if client is None:
            raise ServiceError("Аккаунт не найден")
        if not self.info.get(account_id, {}).get("authorized"):
            raise ServiceError("Аккаунт не авторизован: войдите заново")
        return client

    def list_accounts(self):
        return [self.info[key] for key in sorted(self.clients)]

    def start_auth(self, phone):
        phone = normalize_phone(phone)
        return self.run(self._start_auth(phone))

    async def _start_auth(self, phone):
        account_id = phone[1:]
        client = self.clients.get(account_id)
        if client is None:
            client = TelegramClient(os.path.join(self.sessions_dir, account_id), self.api_id, self.api_hash)
            await client.connect()
            self.clients[account_id] = client
        elif not client.is_connected():
            await client.connect()
        try:
            sent = await client.send_code_request(phone)
        except FloodWaitError as exc:
            raise ServiceError(flood_message(exc.seconds), exc.seconds)
        except PhoneNumberInvalidError:
            raise ServiceError("Некорректный номер телефона")
        except ApiIdInvalidError:
            raise ServiceError("Неверные API_ID/API_HASH — проверьте их в настройках")
        self.code_hashes[phone] = sent.phone_code_hash
        if account_id not in self.info:
            self.info[account_id] = self._placeholder(account_id, False)
        return {"phone": phone}

    def verify_code(self, phone, code):
        phone = normalize_phone(phone)
        code_hash = self.code_hashes.get(phone)
        if not code_hash:
            raise ServiceError("Сначала запросите код для этого номера")
        if not (code or "").strip():
            raise ServiceError("Введите код из Telegram")
        return self.run(self._verify_code(phone, code.strip(), code_hash))

    async def _verify_code(self, phone, code, code_hash):
        account_id = phone[1:]
        client = self.clients.get(account_id)
        if client is None:
            raise ServiceError("Сначала запросите код для этого номера")
        try:
            await client.sign_in(phone=phone, code=code, phone_code_hash=code_hash)
        except SessionPasswordNeededError:
            return {"need_password": True}
        except PhoneCodeInvalidError:
            raise ServiceError("Неверный код")
        except PhoneCodeExpiredError:
            raise ServiceError("Код устарел: запросите новый")
        except FloodWaitError as exc:
            raise ServiceError(flood_message(exc.seconds), exc.seconds)
        self.code_hashes.pop(phone, None)
        await self._load_info(account_id, client)
        return {"need_password": False, "account": self.info[account_id]}

    def verify_password(self, phone, password):
        phone = normalize_phone(phone)
        if not password:
            raise ServiceError("Введите пароль двухэтапной аутентификации")
        return self.run(self._verify_password(phone, password))

    async def _verify_password(self, phone, password):
        account_id = phone[1:]
        client = self.clients.get(account_id)
        if client is None:
            raise ServiceError("Сначала запросите код для этого номера")
        try:
            await client.sign_in(password=password)
        except PasswordHashInvalidError:
            raise ServiceError("Неверный пароль")
        except FloodWaitError as exc:
            raise ServiceError(flood_message(exc.seconds), exc.seconds)
        self.code_hashes.pop(phone, None)
        await self._load_info(account_id, client)
        return {"need_password": False, "account": self.info[account_id]}

    def remove_account(self, account_id):
        return self.run(self._remove_account(account_id))

    async def _remove_account(self, account_id):
        client = self.clients.pop(account_id, None)
        if client is None:
            raise ServiceError("Аккаунт не найден")
        try:
            if client.is_connected() and await client.is_user_authorized():
                await client.log_out()
        except Exception:
            pass
        try:
            await client.disconnect()
        except Exception:
            pass
        self.info.pop(account_id, None)
        for suffix in (".session", ".session-journal"):
            path = os.path.join(self.sessions_dir, account_id + suffix)
            if os.path.exists(path):
                try:
                    os.remove(path)
                except OSError:
                    pass
        avatar_path = os.path.join(self.avatars_dir, account_id + ".jpg")
        if os.path.exists(avatar_path):
            try:
                os.remove(avatar_path)
            except OSError:
                pass
        return {"removed": account_id}
