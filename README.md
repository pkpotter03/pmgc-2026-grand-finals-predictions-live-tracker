# PMGC 2026 Grand Finals — Predictions & Live Tracker

A Next.js application for tracking PUBG Mobile Global Championship (PMGC) 2026 Grand Finals standings, simulating outcomes, and generating team predictions.

## Features

- **Live Standings & Tracker** (`/live` & `/api/live`): Fetches and displays live tournament data.
- **Prediction & Simulation Model** (`lib/model.ts`, `lib/simulate.ts`): Models team performance and simulates Grand Finals scenarios.
- **Data Sources** (`lib/liquipedia.ts`, `lib/pubgm-esports.ts`, `data/pmgc2026.json`): Integrates Liquipedia and PUBG Mobile Esports data alongside local tournament fixtures.

## Tech Stack

- **Framework**: Next.js 16 (App Router)
- **UI**: React 19, Tailwind CSS v4
- **Language**: TypeScript 5

## Getting Started

Install dependencies and start the development server:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser, or visit `/live` for the live tracker.

### Available Scripts

- `npm run dev` — Start the Next.js development server
- `npm run build` — Build the production bundle
- `npm run start` — Start the production server
- `npm run lint` — Run ESLint

## Project Structure

- `app/live/` — Live tracker page and `LiveBoard` client component
- `app/api/live/` — API route serving live tournament data
- `lib/` — Prediction model, simulation engine, and data fetchers (`liquipedia.ts`, `pubgm-esports.ts`)
- `data/pmgc2026.json` — Tournament dataset
- `test/fixtures/` — Official and stage fixture JSON files
- `test-live.ts`, `test-model.ts` — Test scripts for live data and prediction modeling
