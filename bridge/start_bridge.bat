@echo off
cd /d "%~dp0"
echo Starting RepTracker bridge...
start "" /B pythonw ble_bridge.py
timeout /t 2 >nul
start http://localhost:8083
