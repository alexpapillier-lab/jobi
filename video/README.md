# Produktová videa Jobi

Natáčení a střih jsou oddělené:

1. **Záznam** – `e2e/videa/zaznamy.spec.ts` projde skutečnou aplikaci v ukázkovém
   servisu s vymyšlenými daty. `e2e/videa/zaznam.ts` ukládá ostré snímky (2×) a
   časovou osu: značky, kliknutí a psaní i s obdélníky prvků. Výstup:
   `test-results/zaznamy/<nazev>/zaznam.mp4` + `zaznam.json`.
2. **Render** – Remotion podle scénáře (`video/scenare/*.ts`) střihne, zrychlí,
   řídí kameru, kreslí kurzor a kliknutí, přidá titulky, úvod a závěr.

Workflow **Videa do nápovědy** (`.github/workflows/videa-napovedy.yml`) udělá obojí
a nahraje hotová videa jako artefakt. Nic nenasazuje.

## Scénář

Scéna = úsek záznamu mezi dvěma kotvami (`od`, `do` – id události + posun v s):

| pole | význam |
|---|---|
| `rychlost` | zrychlení (může se lišit pro `showcase` / `tutorial`) |
| `rychlostPsani` | psaní do polí se zrychlí ještě tímto násobkem |
| `drzet` | kolik sekund zůstane stát poslední snímek (důležitý výsledek) |
| `kamera` | klíče kamery: `cil` = id události s obdélníkem, obdélník v CSS px nebo `"cele"`; `v` = kdy; `zoom`, `okraj`, `podleFormatu` |
| `titulek` | `nadpis` + `text` – výhoda pro servis, ne popis kliknutí |
| `prechod` | `strih` nebo `prolnuti` |
| `rezimy` | ve kterých režimech scéna je |

Formáty (`src/logika/format.ts`): 16:9 (1920×1080), 4:5 (1080×1350), 9:16 (1080×1920).
Každý má vlastní tvar okna a nejmenší výřez, takže kamera na výšku přiblíží víc.

Používejte jen skutečné funkce Jobi a vymyšlená data. Cena v závěru se bere
z `src/lib/cenik.ts`.

## Místně

Workflow „Videa do nápovědy“ standardně jen natočí záznam (asi 2 min); render v CI
zapne vstup `render`. Rychlejší je renderovat lokálně:

```bash
cd video && npm ci
# záznam z artefaktu „zaznamy“ rozbalte do video/public/zaznamy/
npm run studio            # náhled a ladění
node render.mjs --rezim showcase --format 16x9
```

Hudba a zvuky: `public/audio/` (jen licencované), props `hudba` a `zvukKliku`.
Remotion má vlastní licenci (zdarma pro jednotlivce a firmy do 3 lidí, viz remotion.dev/license).
