#!/bin/zsh
cd -- "${0:A:h}" || exit 1
url=http://127.0.0.1:5173/
if curl --silent --fail --max-time 2 "$url" | grep -q '<title>Midnight Apex</title>'; then
  exec open "$url"
fi

if ! command -v npm >/dev/null && [[ -s "$HOME/.nvm/nvm.sh" ]]; then
  source "$HOME/.nvm/nvm.sh"
fi
if ! command -v npm >/dev/null; then
  echo 'Install Node.js 22.12 or newer to run Midnight Apex.'
  exit 1
fi
if [[ ! -x node_modules/.bin/vite ]]; then
  npm ci || exit 1
fi
echo 'Keep this window open while playing. Press Control-C to stop the game server.'
exec npm run dev -- --host 127.0.0.1 --open
