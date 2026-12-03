@echo off
setlocal
cd /d "%~dp0"

if exist "C:\python\python.exe" (
    "C:\python\python.exe" "%~dp0scripts\serve.py" --open
) else (
    where py >nul 2>&1
    if not errorlevel 1 (
        py -3 "%~dp0scripts\serve.py" --open
    ) else (
        where python >nul 2>&1
        if errorlevel 1 (
            echo Python 3 is needed to start the meadow.
            pause
            exit /b 1
        )
        python "%~dp0scripts\serve.py" --open
    )
)

if errorlevel 1 pause
