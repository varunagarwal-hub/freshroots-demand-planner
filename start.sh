#!/bin/bash
# Freshroots Demand Planner - start file for Mac (and Linux).
cd "$(dirname "$0")" || exit 1

# 1. Node.js (free)
if ! command -v node >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "Node.js is not installed yet. Installing it with Homebrew..."
    brew install node || { echo "Please install Node.js LTS from https://nodejs.org and run this again."; read -r -p "Press Enter to close."; exit 1; }
  else
    echo "Node.js is not installed. Please install the LTS version from https://nodejs.org"
    echo "then double-click this file again."
    open "https://nodejs.org" 2>/dev/null
    read -r -p "Press Enter to close."
    exit 1
  fi
fi
NODE_MAJOR=$(node -v | sed 's/^v//; s/\..*//')
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "Your Node.js is too old (version $NODE_MAJOR). Please install the LTS version from https://nodejs.org"
  read -r -p "Press Enter to close."
  exit 1
fi

# 2. The app's packages (first start only)
if [ ! -d node_modules/express ]; then
  echo "First start: installing the app's free packages. This takes about a minute..."
  npm install --no-fund --no-audit --omit=dev || { echo "Installing packages failed. Check your internet connection."; read -r -p "Press Enter to close."; exit 1; }
fi

# 3. Settings file for the Gemini key
[ -f .env ] || cp .env.example .env

# 4. Start (the browser opens by itself)
node src/server.js
