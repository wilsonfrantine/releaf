/** Join controller with drag-and-drop and touch-friendly up/down reordering. */

import { S } from "./state.js";
import { $, el, fmtSize, toast } from "./utils.js";

export class JoinerController {
  constructor({ onStateChanged }) {
    this.onStateChanged = onStateChanged;
    this.dragFrom = -1;
  }

  init() {
    $("addCurrent")?.addEventListener("click", () => this.addCurrentDoc());
    $("addCurrentTop")?.addEventListener("click", () => this.addCurrentDoc());
  }

  addCurrentDoc() {
    if (!S.doc) {
      toast("Abra um PDF primeiro.");
      return;
    }
    if (S.doc.isReflow) {
      toast("O modo Juntar aceita apenas arquivos PDF.");
      return;
    }
    const exists = S.join.some((item) => item.file === S.doc.file || (item.name === S.doc.name && item.size === S.doc.size));
    if (exists) {
      toast(`${S.doc.name} já está na lista.`);
      return;
    }
    S.join.push({
      kind: "pdf-ref",
      file: S.doc.file,
      name: S.doc.name,
      size: S.doc.size,
      pageCount: S.doc.pageCount,
      outline: S.doc.outline,
      dispose() {},
    });
    this.paint();
    this.onStateChanged?.();
  }

  moveItem(from, to) {
    if (to < 0 || to >= S.join.length || from === to) return;
    const [moved] = S.join.splice(from, 1);
    S.join.splice(to, 0, moved);
    this.paint();
    this.onStateChanged?.();
  }

  removeItem(index) {
    S.join.splice(index, 1);
    this.paint();
    this.onStateChanged?.();
  }

  paint() {
    const list = $("joinList");
    if (!list) return;
    list.replaceChildren();

    const totalPages = S.join.reduce((acc, item) => acc + item.pageCount, 0);
    const totalBytes = S.join.reduce((acc, item) => acc + item.size, 0);

    $("joinCount").textContent = String(S.join.length);
    $("joinStatFiles").textContent = String(S.join.length);
    $("joinStatPages").textContent = totalPages.toLocaleString();
    $("joinStatSize").textContent = fmtSize(totalBytes);

    if (!S.join.length) {
      list.appendChild(
        el("li", "empty-row", "Adicione 2 ou mais PDFs aqui para combiná-los em um único arquivo.")
      );
      return;
    }

    S.join.forEach((item, i) => {
      const li = el("li", "join-row");
      li.draggable = true;

      li.ondragstart = () => {
        this.dragFrom = i;
        li.classList.add("is-dragging");
      };
      li.ondragend = () => {
        li.classList.remove("is-dragging");
        this.dragFrom = -1;
      };
      li.ondragover = (e) => e.preventDefault();
      li.ondrop = (e) => {
        e.preventDefault();
        if (this.dragFrom >= 0) this.moveItem(this.dragFrom, i);
      };

      const grip = el("span", "join-grip", "⠿");
      const num = el("span", "seg-no", String(i + 1).padStart(2, "0"));
      const info = el("div", "join-info");
      info.append(
        el("div", "join-name", item.name),
        el("div", "join-meta", `${item.pageCount} págs. · ${fmtSize(item.size)}`)
      );

      const controls = el("div", "join-row-actions");
      const up = el("button", "icon-mini-btn", "↑");
      up.type = "button";
      up.title = "Mover para cima";
      up.disabled = i === 0;
      up.onclick = () => this.moveItem(i, i - 1);

      const down = el("button", "icon-mini-btn", "↓");
      down.type = "button";
      down.title = "Mover para baixo";
      down.disabled = i === S.join.length - 1;
      down.onclick = () => this.moveItem(i, i + 1);

      const remove = el("button", "icon-mini-btn", "✕");
      remove.type = "button";
      remove.title = "Remover arquivo";
      remove.onclick = () => this.removeItem(i);

      controls.append(up, down, remove);
      li.append(grip, num, info, controls);
      list.appendChild(li);
    });
  }
}
