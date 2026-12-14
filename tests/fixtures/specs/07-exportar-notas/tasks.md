# Fase 7 — Exportar notas · Tareas

> **Estado:** ✅ Aprobado (2026-11-27) · 🟣 Implementando
> **Requisitos:** [`requirements.md`](requirements.md) · **Diseño:** [`design.md`](design.md) (aprobado 2026-11-27)

## Cómo usar esta lista
- En orden, una cada vez, ≤ ~2 h, un commit por tarea.
- Al terminar: marcar `[x]` + hash del commit.

---

## Bloque A — Datos y main

- [x] **1. Modelo y contrato**
  - `src/shared/export.ts` con `ExportFormat`.
  - _Req: R7.1_ · _Diseño: §3_
  - **Verificación:** `npm test` en verde.
  - _Commit:_ `2a61d66`

- [X] **2. Servicio `exporter.ts`**
  - Convierte a Markdown.
    - [ ] 9. Subtarea sangrada que no cuenta.
  - _Commit:_ `3b72e10`

## Bloque B — Interfaz

- [ ] **3. Botón «Exportar»** (antes 3–4)
  - _Req: R7.1, R7.2_

- [ ] **4. Elegir PDF**
  - _Req: R7.2_

---

## Trazabilidad
| Requisito | Tareas |
|---|---|
| R7.1 | 1, 2, 3 |
| R7.2 | 4 |
