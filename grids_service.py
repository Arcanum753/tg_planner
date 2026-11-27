import json
import os
import re
import tempfile
import threading
import uuid
from datetime import date, datetime

from account_manager import ServiceError

TIME_RE = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
INT_RE = re.compile(r"^-?\d+$")
POSITIVE_RE = re.compile(r"^\d+$")


class GridsStore:
    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.items = self._read()

    def list(self):
        with self.lock:
            return [dict(item) for item in self.items]

    def create(self, data):
        payload = data if isinstance(data, dict) else {}
        with self.lock:
            item = self._normalize(payload, None)
            item = {"id": str(uuid.uuid4()), **item}
            self.items.append(item)
            self._write()
            return dict(item)

    def update(self, grid_id, data):
        payload = data if isinstance(data, dict) else {}
        with self.lock:
            index = self._index(grid_id)
            if index is None:
                return None
            item = self._normalize(payload, self.items[index])
            item["id"] = self.items[index]["id"]
            self.items[index] = item
            self._write()
            return dict(item)

    def delete(self, grid_id):
        with self.lock:
            index = self._index(grid_id)
            if index is None:
                return None
            self.items.pop(index)
            self._write()
            return {"deleted": grid_id}

    def _index(self, grid_id):
        for position, item in enumerate(self.items):
            if item.get("id") == grid_id:
                return position
        return None

    def _defaults(self):
        return {
            "name": "Новая сетка",
            "account_id": "",
            "chat_id": None,
            "chat_title": "",
            "target_date": date.today().isoformat(),
            "start_time": "09:00",
            "end_time": "17:00",
            "step_minutes": 60,
        }

    def _normalize(self, data, base):
        if base is None:
            result = self._defaults()
        else:
            defaults = self._defaults()
            result = {key: base.get(key, defaults[key]) for key in defaults}
        if "name" in data:
            result["name"] = self._name(data.get("name"))
        if "account_id" in data:
            result["account_id"] = self._account_id(data.get("account_id"))
        if "chat_id" in data:
            result["chat_id"] = self._chat_id(data.get("chat_id"))
        if "chat_title" in data:
            result["chat_title"] = self._chat_title(data.get("chat_title"))
        if "target_date" in data:
            result["target_date"] = self._target_date(data.get("target_date"))
        if "start_time" in data:
            result["start_time"] = self._time(data.get("start_time"), "начала")
        if "end_time" in data:
            result["end_time"] = self._time(data.get("end_time"), "окончания")
        if "step_minutes" in data:
            result["step_minutes"] = self._step(data.get("step_minutes"))
        if result["end_time"] <= result["start_time"]:
            raise ServiceError("Время окончания должно быть позже времени начала")
        return result

    def _name(self, value):
        if not isinstance(value, str):
            raise ServiceError("Название сетки должно быть строкой")
        text = value.strip()
        return text or "Новая сетка"

    def _account_id(self, value):
        if value is None:
            return ""
        if not isinstance(value, str):
            raise ServiceError("Некорректный аккаунт")
        text = value.strip()
        if text and not text.isdigit():
            raise ServiceError("Некорректный аккаунт")
        return text

    def _chat_id(self, value):
        if value is None or value == "":
            return None
        if isinstance(value, bool):
            raise ServiceError("Некорректный канал")
        if isinstance(value, int):
            return value
        if isinstance(value, str) and INT_RE.match(value.strip()):
            return int(value.strip())
        raise ServiceError("Некорректный канал")

    def _chat_title(self, value):
        if value is None:
            return ""
        if not isinstance(value, str):
            raise ServiceError("Некорректное название канала")
        return value.strip()

    def _target_date(self, value):
        if not isinstance(value, str) or not DATE_RE.match(value.strip()):
            raise ServiceError("Укажите дату в формате ГГГГ-ММ-ДД")
        text = value.strip()
        try:
            parsed = datetime.strptime(text, "%Y-%m-%d")
        except ValueError:
            raise ServiceError("Некорректная дата")
        return parsed.date().isoformat()

    def _time(self, value, label):
        if not isinstance(value, str) or not TIME_RE.match(value.strip()):
            raise ServiceError(f"Укажите время {label} в формате ЧЧ:ММ")
        return value.strip()

    def _step(self, value):
        if isinstance(value, bool):
            raise ServiceError("Шаг должен быть целым числом от 1 до 1440 минут")
        if isinstance(value, int):
            number = value
        elif isinstance(value, str) and POSITIVE_RE.match(value.strip()):
            number = int(value.strip())
        else:
            raise ServiceError("Шаг должен быть целым числом от 1 до 1440 минут")
        if number < 1 or number > 1440:
            raise ServiceError("Шаг должен быть целым числом от 1 до 1440 минут")
        return number

    def _read(self):
        try:
            with open(self.path, "r", encoding="utf-8") as handle:
                data = json.load(handle)
        except (OSError, ValueError):
            return []
        if not isinstance(data, list):
            return []
        items = []
        for entry in data:
            if not isinstance(entry, dict):
                continue
            grid_id = entry.get("id")
            if not isinstance(grid_id, str) or not grid_id:
                continue
            try:
                item = self._normalize(entry, None)
            except ServiceError:
                continue
            item = {"id": grid_id, **item}
            items.append(item)
        return items

    def _write(self):
        directory = os.path.dirname(os.path.abspath(self.path))
        os.makedirs(directory, exist_ok=True)
        handle = tempfile.NamedTemporaryFile(
            "w",
            encoding="utf-8",
            dir=directory,
            prefix=".grids-",
            suffix=".tmp",
            delete=False,
        )
        temp_name = handle.name
        try:
            with handle:
                json.dump(self.items, handle, ensure_ascii=False, indent=2)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temp_name, self.path)
        except Exception:
            try:
                os.unlink(temp_name)
            except OSError:
                pass
            raise
