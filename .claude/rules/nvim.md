---
paths: ["nvim/**"]
---

# Neovim (`nvim/.config/nvim/`)

Built on **LazyVim**: specs in `lua/plugins/*.lua` are **merged** with LazyVim's, so extend a list option (e.g. `ensure_installed`) with the `opts = function(_, opts)` form and `vim.list_extend`, as `lsp.lua` and `proto.lua` do. Prettier runs only in repos with their own Prettier config. `selene` and `luacheck` come from Mason and run only inside Neovim, not on PATH.
