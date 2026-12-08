/** Linear-style Command Palette (Cmd+K / Ctrl+K). */

import { S } from "./state.js";
import { $, el } from "./utils.js";

export class CommandPalette {
  constructor({ getCommands }) {
    this.getCommands = getCommands;
    this.isOpen = false;
    this.selectedIndex = 0;
    this.filtered = [];
  }

  init() {
    const modal = $("cmdkModal");
    const input = $("cmdkInput");
    if (!modal || !input) return;

    modal.addEventListener("click", (e) => {
      if (e.target === modal) this.close();
    });

    input.addEventListener("input", () => {
      this.selectedIndex = 0;
      this.render(input.value);
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (this.filtered.length) {
          this.selectedIndex = (this.selectedIndex + 1) % this.filtered.length;
          this.syncActiveRow();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (this.filtered.length) {
          this.selectedIndex = (this.selectedIndex - 1 + this.filtered.length) % this.filtered.length;
          this.syncActiveRow();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        const item = this.filtered[this.selectedIndex];
        if (item) {
          this.close();
          item.run();
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.close();
      }
    });
  }

  open() {
    const modal = $("cmdkModal");
    const input = $("cmdkInput");
    if (!modal || !input) return;
    this.isOpen = true;
    modal.hidden = false;
    input.value = "";
    this.selectedIndex = 0;
    this.render("");
    requestAnimationFrame(() => input.focus());
  }

  close() {
    const modal = $("cmdkModal");
    if (!modal) return;
    this.isOpen = false;
    modal.hidden = true;
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  render(query) {
    const list = $("cmdkList");
    if (!list) return;
    list.replaceChildren();

    const q = query.trim().toLowerCase();
    const all = this.getCommands();
    this.filtered = all.filter((cmd) => {
      if (cmd.requiresDoc && !S.doc) return false;
      if (!q) return true;
      return `${cmd.label} ${cmd.group} ${cmd.keywords || ""}`.toLowerCase().includes(q);
    });

    if (!this.filtered.length) {
      list.appendChild(el("li", "cmdk-empty", "Nenhum comando encontrado."));
      return;
    }

    this.selectedIndex = Math.min(this.selectedIndex, this.filtered.length - 1);

    this.filtered.forEach((cmd, idx) => {
      const li = el("li", "cmdk-item");
      li.dataset.index = String(idx);
      if (idx === this.selectedIndex) li.classList.add("is-active");

      const left = el("div", "cmdk-item-main");
      left.append(el("span", "cmdk-group", cmd.group), el("span", "cmdk-label", cmd.label));
      li.appendChild(left);

      if (cmd.shortcut) {
        li.appendChild(el("kbd", "cmdk-kbd", cmd.shortcut));
      }

      li.onmouseenter = () => {
        this.selectedIndex = idx;
        this.syncActiveRow();
      };
      li.onclick = () => {
        this.close();
        cmd.run();
      };
      list.appendChild(li);
    });
  }

  syncActiveRow() {
    const rows = $("cmdkList")?.querySelectorAll(".cmdk-item") || [];
    rows.forEach((row, idx) => {
      const active = idx === this.selectedIndex;
      row.classList.toggle("is-active", active);
      if (active) row.scrollIntoView({ block: "nearest" });
    });
  }
}
