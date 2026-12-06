import logging
import os
import shutil
import uuid
from functools import wraps

from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request
from werkzeug.utils import secure_filename

from account_manager import AccountManager, ServiceError
from grids_service import GridsStore
from telegram_service import MAX_FILES, TelegramService

load_dotenv()

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
SESSIONS_DIR = os.path.join(BASE_DIR, "sessions")
UPLOADS_DIR = os.path.join(BASE_DIR, "static", "uploads")
AVATARS_DIR = os.path.join(BASE_DIR, "static", "avatars")
THUMBS_DIR = os.path.join(BASE_DIR, "static", "thumbs")
for directory in (SESSIONS_DIR, UPLOADS_DIR, AVATARS_DIR, THUMBS_DIR):
    os.makedirs(directory, exist_ok=True)

API_ID = os.getenv("API_ID", "").strip()
API_HASH = os.getenv("API_HASH", "").strip()

manager = AccountManager(
    int(API_ID) if API_ID.isdigit() else 0,
    API_HASH,
    SESSIONS_DIR,
    AVATARS_DIR,
)
service = TelegramService(manager, THUMBS_DIR)
grids_store = GridsStore(os.path.join(BASE_DIR, "grids.json"))
manager.start()

app = Flask(__name__)
app.config["SECRET_KEY"] = os.getenv("FLASK_SECRET_KEY") or "tg-planner-local-secret"
app.config["MAX_CONTENT_LENGTH"] = 21 * 1024 * 1024 * 1024

logger = logging.getLogger(__name__)


def ok(data=None):
    payload = {"ok": True}
    if data:
        payload.update(data)
    return jsonify(payload)


def fail(message, flood_wait=None, status=400):
    payload = {"ok": False, "error": str(message)}
    if flood_wait:
        payload["flood_wait"] = flood_wait
    return jsonify(payload), status


def api_view(view):
    @wraps(view)
    def wrapper(*args, **kwargs):
        try:
            return view(*args, **kwargs)
        except ServiceError as exc:
            return fail(exc.message, exc.flood_wait)
        except (TypeError, ValueError):
            return fail("Некорректные параметры запроса")
        except Exception as exc:
            logger.exception("Необработанная ошибка запроса")
            return fail(str(exc) or "Внутренняя ошибка сервера", status=500)
    return wrapper


def require_configured():
    if not manager.configured:
        raise ServiceError("Укажите API_ID и API_HASH в окне авторизации или в настройках")


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/config")
@api_view
def get_config():
    return ok({
        "configured": manager.configured,
        "api_id": str(manager.api_id) if manager.api_id else "",
        "api_hash": manager.api_hash or "",
    })


@app.route("/api/config", methods=["POST"])
@api_view
def set_config():
    data = request.get_json(force=True)
    api_id = str(data.get("api_id", "")).strip()
    api_hash = str(data.get("api_hash", "")).strip()
    if not api_id.isdigit():
        return fail("API_ID должен быть числом")
    if not api_hash:
        return fail("Введите API_HASH")
    with open(os.path.join(BASE_DIR, ".env"), "w", encoding="utf-8") as env_file:
        env_file.write(f"API_ID={api_id}\nAPI_HASH={api_hash}\nFLASK_SECRET_KEY={app.config['SECRET_KEY']}\n")
    manager.configure(int(api_id), api_hash)
    return ok({"configured": True})


@app.route("/api/accounts")
@api_view
def list_accounts():
    require_configured()
    return ok({"accounts": manager.list_accounts()})


@app.route("/api/accounts/start", methods=["POST"])
@api_view
def start_auth():
    require_configured()
    data = request.get_json(force=True)
    return ok(manager.start_auth(data.get("phone", "")))


@app.route("/api/accounts/verify", methods=["POST"])
@api_view
def verify_code():
    require_configured()
    data = request.get_json(force=True)
    return ok(manager.verify_code(data.get("phone", ""), data.get("code", "")))


@app.route("/api/accounts/2fa", methods=["POST"])
@api_view
def verify_password():
    require_configured()
    data = request.get_json(force=True)
    return ok(manager.verify_password(data.get("phone", ""), data.get("password", "")))


@app.route("/api/accounts/<account_id>", methods=["DELETE"])
@api_view
def remove_account(account_id):
    require_configured()
    return ok(manager.remove_account(account_id))


@app.route("/api/grids")
@api_view
def list_grids():
    return ok({"grids": grids_store.list()})


@app.route("/api/grids", methods=["POST"])
@api_view
def create_grid():
    return ok({"grid": grids_store.create(request.get_json(force=True, silent=True))})


@app.route("/api/grids/<grid_id>", methods=["PUT"])
@api_view
def update_grid(grid_id):
    grid = grids_store.update(grid_id, request.get_json(force=True, silent=True))
    if grid is None:
        return fail("Сетка не найдена", status=404)
    return ok({"grid": grid})


@app.route("/api/grids/<grid_id>", methods=["DELETE"])
@api_view
def delete_grid(grid_id):
    result = grids_store.delete(grid_id)
    if result is None:
        return fail("Сетка не найдена", status=404)
    return ok(result)


@app.route("/api/accounts/<account_id>/dialogs")
@api_view
def get_dialogs(account_id):
    require_configured()
    refresh = request.args.get("refresh") == "1"
    return ok({"dialogs": service.get_dialogs(account_id, refresh)})


@app.route("/api/accounts/<account_id>/chats/<chat_id>/scheduled")
@api_view
def get_scheduled(account_id, chat_id):
    require_configured()
    return ok({"posts": service.get_scheduled(account_id, int(chat_id))})


@app.route("/api/accounts/<account_id>/scheduled-summary")
@api_view
def get_scheduled_summary(account_id):
    require_configured()
    refresh = request.args.get("refresh") == "1"
    chat_id = request.args.get("chat_id", "").strip()
    return ok({"summary": service.get_scheduled_summary(
        account_id, refresh, int(chat_id) if chat_id else None,
    )})


@app.route("/api/posts", methods=["POST"])
@api_view
def create_post():
    require_configured()
    account_id = request.form.get("account_id", "")
    chat_id = int(request.form.get("chat_id", "0"))
    timestamp = int(float(request.form.get("timestamp", "0")))
    text = request.form.get("text", "")
    silent = request.form.get("silent") == "1"
    uploaded = request.files.getlist("files")
    if len(uploaded) > MAX_FILES:
        return fail("Не более 10 файлов на сообщение")
    upload_dir = os.path.join(UPLOADS_DIR, uuid.uuid4().hex)
    os.makedirs(upload_dir, exist_ok=True)
    paths = []
    try:
        for position, item in enumerate(uploaded):
            original = item.filename or ""
            name = secure_filename(original)
            if not name:
                name = f"file_{position}{os.path.splitext(original)[1][:10]}"
            path = os.path.join(upload_dir, f"{position:02d}_{name}")
            item.save(path)
            paths.append(path)
        return ok(service.create_post(account_id, chat_id, text, timestamp, silent, paths, upload_dir))
    finally:
        shutil.rmtree(upload_dir, ignore_errors=True)


@app.route("/api/posts/edit", methods=["POST"])
@api_view
def edit_post():
    require_configured()
    data = request.get_json(force=True)
    return ok(service.edit_post(
        data.get("account_id", ""),
        int(data.get("chat_id", 0)),
        int(data.get("message_id", 0)),
        data.get("text", ""),
        int(data.get("timestamp", 0)),
    ))


@app.route("/api/posts/delete", methods=["POST"])
@api_view
def delete_post():
    require_configured()
    data = request.get_json(force=True)
    return ok(service.delete_post(
        data.get("account_id", ""),
        int(data.get("chat_id", 0)),
        int(data.get("message_id", 0)),
    ))


@app.route("/api/posts/send-now", methods=["POST"])
@api_view
def send_now():
    require_configured()
    data = request.get_json(force=True)
    return ok(service.send_now(
        data.get("account_id", ""),
        int(data.get("chat_id", 0)),
        int(data.get("message_id", 0)),
    ))


@app.route("/api/posts/reschedule", methods=["POST"])
@api_view
def reschedule():
    require_configured()
    data = request.get_json(force=True)
    return ok(service.reschedule(
        data.get("account_id", ""),
        int(data.get("chat_id", 0)),
        int(data.get("message_id", 0)),
        int(data.get("timestamp", 0)),
    ))


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, threaded=True, debug=False)
