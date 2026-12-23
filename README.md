# Homey Christmas – Light Effects / Licht Effecten

**[English](#english) · [Nederlands](#nederlands)**

---

## English

Light effects for the lights you already have in Homey (Matter, Hue, Zigbee, Z-Wave, …):
breathing, blinking, softly fading between colours, cycling through a list of colours and
random colours. Made for Christmas lighting, but it works all year round.

The app follows your Homey's language (English or Dutch).

### Installation (one time, with the Homey CLI)

This is a custom app, so you install it from your computer onto your **Homey Pro**.
(Homey Cloud does not support custom apps.)

1. Install **Node.js** (LTS) from https://nodejs.org
2. Open a terminal (Mac: Terminal, Windows: PowerShell) and run:
   ```
   npm install -g homey
   homey login
   ```
3. Get the code and install the app:
   ```
   git clone https://github.com/lucje-81/homey_christmas
   cd homey_christmas
   npm install
   homey app install
   ```
   Pick your Homey when asked. The app stays installed, even when your computer is off.

> Use `homey app install`, not `homey app run`: with `run` the app stops as soon as you close the terminal.

### Flow cards

**Then…**
| Card | What it does |
|---|---|
| Fade between two colours | Brighten → hold → dim → change colour while dark → repeat. With *lights alternating*, neighbouring lights get the opposite colour; with *one after another (chase)* the change travels from light to light. |
| Breathe | Slowly dim and brighten in one colour |
| Cycle through colours | E.g. `red, green, white, gold` or `#FF0000, #00FF00`, with a minimum and maximum brightness. Transition *via dark* or *directly* |
| Blink | N times (0 = endless), then restore, turn off or leave on |
| Random colours | A new colour every X seconds, per light or all the same |
| Set colour | Stops a running effect and sets a fixed colour |
| Stop effect | Stops the effect on a light/zone and turns it **off**, **restores** it or leaves it as is |
| Stop all effects | Emergency button |

**And…** — *An effect is / is not running on [light/zone]*

As a target you pick a single light (or smart plug), a **Homey device group**, a zone (including sub-zones),
a zone with **colour lights only**, or *All lights*. A group is split into its separate lights (sorted by name),
so *lights alternating* also works for groups. The log shows which lights were found in the group.
Colour names work in English and Dutch (`red`/`rood`, `green`/`groen`, `warm white`/`warm wit`, …).

### Example: outdoor Christmas lights

- **When** sunset
  **Then** *Let Zone: Garden fade between red and green: 4 s fade, 2 s hold, from 5% to 100%, lights alternating*
- **When** the time is 23:30
  **Then** *Stop the effect on Zone: Garden and turn off*
- Optional: **When** Homey has started **And** it is between sunset and 23:30 → start the effect again
  (after a Homey restart or app update, an effect does not resume by itself).

### Why this app switches off reliably

- Every light has its own queue: only one command at a time goes to a light, with a short pause
  in between, and outdated commands are skipped.
- Commands to different lights are spread out (default 200 ms), so a zone never fires a burst
  of simultaneous commands at Homey or your Wi-Fi network.
- When stopping, the effect loop ends immediately, pending commands are dropped and the app waits
  until the last command has finished. **Only then** is "off" sent, so no stale "on" can arrive after it.
- After switching off, the app checks after 2 s whether the light really is off and resends up to 3 times.
- A light that keeps failing is taken out of its effect instead of being flooded with commands.
- If a light is switched off another way (switch, app, other flow), its effect stops instead of
  switching it on again. Delayed state reports (common with Matter / Wi-Fi lights) are taken into account.
- Starting a new effect on a light that is already running one takes it over; "restore" still goes
  back to the state from before the first effect.

### Settings (Apps → Light Effects → Configure)

- **Fade method**: by default the lights fade by themselves (smooth, little network traffic).
  Do your lights jump from bright to dark at once? Choose **In steps**.
- **Minimum pause between commands per light** (default 300 ms) and **spread between lights**
  (default 200 ms). Raise them if lights become unreachable.
- Check after switching off / stop on external off — both can be switched on or off.
- Overview of running effects, a *Stop everything and turn off* button and a **log** with the
  latest messages (e.g. which command failed on which light).

### Tips

- With many lights, keep fades at least 2–3 seconds.
- **Matter / Wi-Fi lights**: keep *Light fades by itself*, set the pause to 500–1000 ms and the spread to 300 ms.
  If a light drops out, it usually comes back by itself within a few minutes.
- Lights that are offline are skipped, so they don't hold up the rest.
- Lights without colour (dimmable only) follow the brightness only; plugs without a dimmer just blink on/off.

---

## Nederlands

Lichteffecten voor de lampen die je al in Homey hebt (Matter, Hue, Zigbee, Z-Wave, …):
ademen, knipperen, zacht wisselen tussen kleuren, door een reeks kleuren lopen en
willekeurige kleuren. Gemaakt voor kerstverlichting, maar bruikbaar het hele jaar.

De app volgt de taal van je Homey (Nederlands of Engels).

### Installeren (eenmalig, via de Homey CLI)

Dit is een eigen app, dus je installeert hem vanaf je computer op je **Homey Pro**.
(Homey Cloud ondersteunt geen eigen apps.)

1. Installeer **Node.js** (LTS) van https://nodejs.org
2. Open een terminal (Mac: Terminal, Windows: PowerShell) en voer uit:
   ```
   npm install -g homey
   homey login
   ```
3. Haal de code op en installeer de app:
   ```
   git clone https://github.com/lucje-81/homey_christmas
   cd homey_christmas
   npm install
   homey app install
   ```
   Kies je Homey als daarom gevraagd wordt. De app blijft daarna gewoon geïnstalleerd,
   ook als je computer uit gaat.

> Gebruik `homey app install` en niet `homey app run`: met `run` stopt de app zodra je de terminal sluit.

### Flowkaarten

**Dan…**
| Kaart | Wat het doet |
|---|---|
| Zacht wisselen tussen twee kleuren | Oplichten → vasthouden → dimmen → kleur wisselen in het donker → opnieuw. Met *om-en-om* krijgen naburige lampen de tegengestelde kleur; met *na elkaar (looplicht)* loopt de wissel van lamp naar lamp. |
| Ademen | Langzaam dimmen en oplichten in één kleur |
| Door een reeks kleuren lopen | Bv. `rood, groen, wit, goud` of `#FF0000, #00FF00`, met een minimale en maximale helderheid. *Via donker* of *rechtstreeks* overvloeien |
| Knipperen | N keer (0 = eindeloos), daarna herstellen, uitzetten of aan laten |
| Willekeurige kleuren | Elke X seconden een nieuwe kleur, per lamp of allemaal gelijk |
| Kleur instellen | Stopt een lopend effect en zet een vaste kleur |
| Effect stoppen | Stopt het effect op een lamp/zone en zet **uit**, **herstelt** of laat staan |
| Alle effecten stoppen | Noodknop |

**En…** — *Er loopt een/geen effect op [lamp/zone]*

Als doel kies je een losse lamp (of slimme stekker), een **Homey-apparaatgroep**, een zone (met subzones),
een zone met **alleen kleurlampen**, of *Alle lampen*. Een groep wordt opgesplitst in de afzonderlijke lampen
(gesorteerd op naam), zodat *om-en-om* ook bij groepen werkt. In het logboek zie je welke lampen in de groep gevonden zijn.
Kleurnamen werken in het Nederlands en Engels (`rood`/`red`, `groen`/`green`, `warm wit`/`warm white`, …).

### Voorbeeld: kerstverlichting buiten

- **Als** zonsondergang
  **Dan** *Laat Zone: Tuin wisselen tussen rood en groen: 4 s faden, 2 s vasthouden, van 5% tot 100%, lampen om-en-om*
- **Als** het is 23:30
  **Dan** *Stop het effect op Zone: Tuin en uitzetten*
- Optioneel: **Als** Homey is opgestart **En** het is tussen zonsondergang en 23:30 → start het effect opnieuw
  (na een herstart van Homey of een app-update loopt een effect niet vanzelf verder).

### Waarom deze app betrouwbaar uitschakelt

- Elke lamp heeft een eigen wachtrij: er gaat steeds maar één commando tegelijk naar de lamp,
  met een korte pauze ertussen, en verouderde commando's worden overgeslagen.
- Commando's naar verschillende lampen worden gespreid (standaard 200 ms), zodat een zone nooit
  een piek van gelijktijdige commando's naar Homey of je wifi stuurt.
- Bij stoppen wordt het effect meteen afgebroken, worden openstaande commando's weggegooid en
  wordt gewacht tot het laatste commando klaar is. **Pas daarna** gaat "uit" naar de lamp,
  dus er kan geen oud "aan" meer achteraan komen.
- Na het uitzetten controleert de app na 2 s of de lamp echt uit is en stuurt het anders tot 3 keer opnieuw.
- Een lamp die blijft falen wordt uit het effect gehaald in plaats van overspoeld met commando's.
- Zet iemand de lamp op een andere manier uit (schakelaar, app, andere flow), dan stopt het
  effect voor die lamp in plaats van hem weer aan te zetten. Er wordt rekening gehouden met
  vertraagde statusmeldingen (typisch voor Matter-/wifi-lampen).
- Start je een nieuw effect op een lamp die al een effect heeft, dan neemt het nieuwe het over;
  "herstellen" gaat nog steeds terug naar de toestand van vóór het eerste effect.

### Instellingen (Apps → Licht Effecten → Configureren)

- **Manier van faden**: standaard faden de lampen zelf (vloeiend, weinig netwerkverkeer).
  Springen je lampen in één keer van fel naar donker? Kies dan **In stappen**.
- **Minimale pauze tussen commando's per lamp** (standaard 300 ms) en **spreiding tussen lampen**
  (standaard 200 ms). Verhoog ze als lampen onbereikbaar worden.
- Controleren na uitzetten / stoppen bij extern uitzetten, allebei aan of uit te zetten.
- Overzicht van lopende effecten, een knop *Alles stoppen en uitzetten* en een **logboek** met de
  laatste meldingen (bv. welk commando bij welke lamp mislukte).

### Tips

- Houd fades bij veel lampen op minstens 2–3 seconden.
- **Matter-/wifi-lampen**: laat *Lamp faded zelf* staan, zet de pauze op 500–1000 ms en de spreiding op 300 ms.
  Valt een lamp toch weg, dan komt ze meestal binnen enkele minuten vanzelf terug.
- Lampen die offline zijn worden overgeslagen, zodat ze de rest niet ophouden.
- Lampen zonder kleur (alleen dimbaar) volgen alleen de helderheid; stekkers zonder dimmer knipperen alleen aan/uit.
