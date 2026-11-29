# Licht Effecten voor Homey Pro

Lichteffecten voor je bestaande lampen (Hue, Zigbee, Z-Wave, enz.): ademen, knipperen,
zacht wisselen tussen kleuren, door een kleurenreeks lopen en willekeurige kleuren.

## Installeren (eenmalig, via de Homey CLI)

Dit is een eigen app, dus je installeert hem vanaf je computer op je Homey Pro.
(Homey Cloud ondersteunt geen eigen apps.)

1. Installeer **Node.js** (LTS) van https://nodejs.org
2. Open een terminal (Mac: Terminal, Windows: PowerShell) en voer uit:
   ```
   npm install -g homey
   homey login
   ```
3. Pak de zip uit, ga naar de map en installeer:
   ```
   cd homey_christmas
   npm install
   homey app install
   ```
   Kies je Homey als daarom gevraagd wordt. De app blijft daarna gewoon geïnstalleerd,
   ook als je computer uit gaat.

> Gebruik `homey app install` en niet `homey app run`: met `run` stopt de app zodra je de terminal sluit.

## Flowkaarten

**Dan…**
| Kaart | Wat het doet |
|---|---|
| Zacht wisselen tussen twee kleuren | Oplichten → vasthouden → dimmen → kleur wisselen in het donker → opnieuw. Met *om-en-om* krijgen naburige lampen de tegengestelde kleur. |
| Ademen | Langzaam dimmen en oplichten in één kleur |
| Door een reeks kleuren lopen | Bv. `rood, groen, wit, goud` of `#FF0000, #00FF00`. *Via donker* of *rechtstreeks* overvloeien |
| Knipperen | N keer (0 = eindeloos), daarna herstellen, uitzetten of aan laten |
| Willekeurige kleuren | Elke X seconden een nieuwe kleur, per lamp of allemaal gelijk |
| Kleur instellen | Stopt een lopend effect en zet een vaste kleur |
| Effect stoppen | Stopt het effect op een lamp/zone en zet **uit**, **herstelt** of laat staan |
| Alle effecten stoppen | Noodknop |

**En…** — *Er loopt een/geen effect op [lamp/zone]*

Als doel kies je een losse lamp (of slimme stekker), een zone (met subzones) of *Alle lampen*.

## Voorbeeld: kerstverlichting buiten

- **Als** zonsondergang
  **Dan** *Laat Zone: Tuin wisselen tussen rood en groen: 4 s faden, 2 s vasthouden, van 5% tot 100%, lampen om-en-om*
- **Als** het is 23:30
  **Dan** *Stop het effect op Zone: Tuin en uitzetten*
- Optioneel: **Als** Homey is opgestart **En** het is tussen zonsondergang en 23:30 → start het effect opnieuw
  (na een herstart van Homey of een app-update loopt een effect niet vanzelf verder).

## Waarom deze app betrouwbaarder uitschakelt

- Elke lamp heeft een eigen wachtrij: er gaat steeds maar één commando tegelijk naar de lamp,
  en verouderde commando's worden overgeslagen. Zo raakt Zigbee/Z-Wave niet overbelast.
- Bij stoppen wordt de lus meteen afgebroken, worden openstaande commando's weggegooid en
  wordt gewacht tot het laatste commando klaar is. **Pas daarna** gaat "uit" naar de lamp,
  dus er kan geen oud "aan" meer achteraan komen.
- Na het uitzetten controleert de app na 2 s of de lamp echt uit is en stuurt het anders
  tot 3 keer opnieuw.
- Zet iemand de lamp op een andere manier uit (schakelaar, app, andere flow), dan stopt het
  effect voor die lamp in plaats van hem weer aan te zetten.
- Start je een nieuw effect op een lamp die al een effect heeft, dan neemt het nieuwe het over;
  "herstellen" gaat nog steeds terug naar de toestand van vóór het eerste effect.

## Instellingen (Apps → Licht Effecten → Configureren)

- **Manier van faden**: standaard faden de lampen zelf (vloeiend, weinig netwerkverkeer).
  Springen je lampen in één keer van fel naar donker? Kies dan **In stappen** (bv. 400 ms per stap).
- Controleren na uitzetten / stoppen bij extern uitzetten, allebei aan of uit te zetten.
- Overzicht van lopende effecten en een knop *Alles stoppen en uitzetten*.

## Tips

- Houd fades bij veel lampen tegelijk op minimaal ~1–2 seconden. Bij Hue telt de limiet van de bridge (ongeveer 10 commando's per seconde).
- Lampen die offline zijn worden overgeslagen, zodat ze de rest niet ophouden.
- Lampen zonder kleur (alleen dimbaar) volgen alleen de helderheid; stekkers zonder dimmer knipperen alleen aan/uit.
