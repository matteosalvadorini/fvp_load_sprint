# fvp_load_sprint

Web app (PWA) per iPhone che cronometra uno sprint con la fotocamera, e calcola il profilo forza-velocità-potenza (Samozino et al. 2016).

- `index.html`: fase 1, test della fotocamera (fps reali, obiettivi, Pose Landmarker).
- `fvp.html`: profilo forza-velocità-potenza dai tempi ai cancelli (`fvp.html#esempio` carica l'esempio del foglio Excel).
- `src/fvp/fvp.ts`: calcoli puri (`fvpFromSplits`, `fvpFromVelocity`, `parallaxMarkers`).

Comandi: `npm install`, `npm run dev`, `npm test`, `npm run build`. Pubblicazione automatica su GitHub Pages a ogni push su `main`.

Tutto gira sul telefono: nessun video o dato viene inviato fuori.
