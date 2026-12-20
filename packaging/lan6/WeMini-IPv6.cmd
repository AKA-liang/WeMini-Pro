@echo off
chcp 65001 >nul
title WeMini IPv6
"%ProgramFiles%\nodejs\node.exe" "%~dp0windows.cjs"
if errorlevel 1 pause
