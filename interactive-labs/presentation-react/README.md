# Presentación: Sistemas Distribuidos (React + Vite)

Presentación interactiva sobre conceptos de sistemas distribuidos (fallos parciales, redes no confiables, relojes no confiables, pausas de procesos, quórum y lints), construida con React 19, Vite y anime.js.

## Requisitos

- Node.js 18 o superior (recomendado 20+)
- npm 9+ (o pnpm / yarn si lo prefieres)

Verifica tu versión:

```bash
node -v
npm -v
```

## Instalación

Desde la raíz del repositorio:

```bash
cd interactive-labs/presentation-react
npm install
```

## Ejecutar en local

Arranca el servidor de desarrollo con recarga en caliente:

```bash
npm run dev
```

Vite mostrará una URL local (por defecto `http://localhost:5173`). Ábrela en el navegador.

### Exponer en la red local

Para abrir la presentación desde otro dispositivo en la misma red (por ejemplo un iPad o una segunda laptop):

```bash
npm run dev -- --host
```

Vite imprimirá una URL `Network:` con la IP de tu máquina (ej. `http://192.168.1.42:5173`). Abre esa URL en el dispositivo remoto.

## Build de producción

Para generar los archivos estáticos optimizados:

```bash
npm run build
```

El resultado queda en `dist/`. Para probarlo localmente:

```bash
npm run preview
```

Puedes servir `dist/` desde cualquier hosting estático (Netlify, Vercel, GitHub Pages, Nginx, etc.).

## Controles de la presentación

- Flechas `←` / `→` o `Espacio` para navegar entre slides
- Menú de navegación disponible en la UI

## Scripts disponibles

| Script | Descripción |
| --- | --- |
| `npm run dev` | Servidor de desarrollo con HMR |
| `npm run build` | Build de producción en `dist/` |
| `npm run preview` | Sirve el build de producción |
| `npm run lint` | Ejecuta ESLint sobre el proyecto |

## Estructura

```
src/
├── App.jsx                 # Composición principal
├── components/             # SlideShell, Nav, Modal, InfoBox, AnimationStage
├── hooks/                  # useSlides, useAnime
└── slides/                 # Un archivo por slide temática
```
