#!/bin/sh
# Double-click this file (or run ./start.command) to open minipg academy.
cd "$(dirname "$0")"
exec node academy/server.js
