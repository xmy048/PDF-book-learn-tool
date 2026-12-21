#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
zhiye_node="${ZHIYE_NODE:-}"
if [ -z "$zhiye_node" ]; then
  if [ -x "$PWD/runtime/node/bin/node" ]; then
    zhiye_node="$PWD/runtime/node/bin/node"
  elif command -v node >/dev/null 2>&1; then
    zhiye_node="$(command -v node)"
  else
    echo '需要 Node.js 24。安装后重试，或设置 ZHIYE_NODE 为 Node 24 可执行文件路径。'
    exit 1
  fi
fi
export PATH="$(dirname "$zhiye_node"):$PATH"
zhiye_mode=(--daemon)
for zhiye_arg in "$@"; do
  case "$zhiye_arg" in
    --daemon|--foreground|--stop|--status|--logs|--restart) zhiye_mode=(); break ;;
  esac
done
if [ "$(uname -s)" != "Linux" ]; then zhiye_mode=(); fi
exec "$zhiye_node" scripts/start.mjs "${zhiye_mode[@]}" "$@"
