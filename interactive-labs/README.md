# DDIA Lab - Presentacion de Sistemas Distribuidos

Presentacion interactiva basada en **"Designing Data-Intensive Applications" (DDIA) Capitulo 8: The Trouble with Distributed Systems**.

Cubre fallas parciales, redes no confiables, relojes no confiables, process pauses, quorum y lints distribuidos.

---

## Requisitos previos

- [Node.js 18+](https://nodejs.org/) y npm

---

## Frontend React (Presentacion)

La presentacion interactiva esta construida con React 19 + Vite.

### Instalacion

```bash
cd presentation-react

# Instalar dependencias
npm install
```

### Modo desarrollo

```bash
npm run dev
```

Abre [http://localhost:5173](http://localhost:5173) en tu navegador.

### Build de produccion

```bash
# Generar build optimizado
npm run build

# Previsualizar el build
npm run preview
```

### Linting

```bash
npm run lint
```

---

## Puertos

| Servicio | Puerto local |
|----------|-------------|
| Frontend (dev) | 5173 |
