@echo off
chcp 65001 >nul
title BIST Terminal
cd /d "%~dp0"

where py >nul 2>nul && (set PY=py -3) || (set PY=python)
%PY% --version >nul 2>nul
if errorlevel 1 (
  echo Python bulunamadi. https://www.python.org/downloads/ adresinden Python 3.10 veya ustunu kurun.
  echo Kurulumda "Add python.exe to PATH" kutusunu isaretlemeyi unutmayin.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Ilk kurulum yapiliyor, bu bir kere olur ve 1-2 dakika surebilir...
  %PY% -m venv .venv || (echo Sanal ortam olusturulamadi. & pause & exit /b 1)
  ".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
)
".venv\Scripts\python.exe" -m pip install -q -r requirements.txt || (echo Paketler kurulamadi. & pause & exit /b 1)

echo BIST Terminal aciliyor: http://127.0.0.1:8765
echo Kapatmak icin bu pencereyi kapatin.
".venv\Scripts\python.exe" server.py
pause
