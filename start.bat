@echo off
title Telegram Planner
cd /d "%~dp0"
python app.py
echo.
echo Server stopped. Press any key to close this window...
pause >nul
