@echo off
setlocal
set "NoDefaultCurrentDirectoryInExePath=1"

where pyw >nul 2>&1
if not errorlevel 1 (
  pyw -3 -I -c "import tkinter" >nul 2>&1
  if not errorlevel 1 goto :run_pyw
)

where pythonw >nul 2>&1
if not errorlevel 1 (
  pythonw -I -c "import tkinter" >nul 2>&1
  if not errorlevel 1 goto :run_pythonw
)

where py >nul 2>&1
if not errorlevel 1 (
  py -3 -I -c "import tkinter" >nul 2>&1
  if not errorlevel 1 goto :run_py
)

where python >nul 2>&1
if not errorlevel 1 (
  python -I -c "import tkinter" >nul 2>&1
  if not errorlevel 1 goto :run_python
)

echo.
echo Fehler: Kein Python 3 mit Tkinter gefunden.
echo Bitte installiere Python 3 ^(inkl. tcl/tk^) von https://www.python.org/downloads/windows/
echo und starte start-windows.bat danach erneut.
echo.
pause
exit /b 1

:run_pyw
start "" pyw -3 -I "%~dp0git_watcher.py" %*
exit /b 0

:run_pythonw
start "" pythonw -I "%~dp0git_watcher.py" %*
exit /b 0

:run_py
start "" /MIN py -3 -I "%~dp0git_watcher.py" %*
exit /b 0

:run_python
start "" /MIN python -I "%~dp0git_watcher.py" %*
exit /b 0
