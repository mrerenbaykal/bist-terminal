@echo off
rem Windows uygulamasini derler: dist\BIST Terminal.exe
cd /d "%~dp0.."
where py >nul 2>nul && (set PY=py -3) || (set PY=python)
if not exist .venv\Scripts\python.exe %PY% -m venv .venv
.venv\Scripts\python -m pip install -q -r requirements-app.txt || goto hata
.venv\Scripts\python paketleme\ikon_uret.py || goto hata
.venv\Scripts\python -m PyInstaller --noconfirm --log-level WARN --distpath dist --workpath build paketleme\bist_terminal.spec || goto hata
echo Hazir: dist\BIST Terminal.exe
pause
exit /b 0
:hata
echo Derleme basarisiz oldu.
pause
exit /b 1
