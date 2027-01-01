<p align="center">
  <a href="https://courtyard-tag.vercel.app/"><img src="docs/images/gi11.svg" width="134" alt="GI11"></a>
</p>
<h1 align="center">Giborei Israel · Courtyard Tag</h1>
<p align="center"><strong>Chase hovering bots through a Kfar Saba park or take on three friends in Sky Court.</strong></p>
<p align="center">
  <a href="https://courtyard-tag.vercel.app/"><img src="https://img.shields.io/badge/Play_in_browser-65efdb?style=for-the-badge&amp;logo=googlechrome&amp;logoColor=111f1e" alt="Play in browser"></a>
  <img src="https://img.shields.io/badge/Three.js-WebGL_2-ffcc54?style=for-the-badge&amp;logo=threedotjs&amp;logoColor=white" alt="Three.js · WebGL 2">
  <img src="https://img.shields.io/badge/Node.js-22%2B-65efdb?style=for-the-badge&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js 22+">
  <img src="https://img.shields.io/badge/Vercel-client-ffcc54?style=for-the-badge&amp;logo=vercel" alt="Vercel client">
  <img src="https://img.shields.io/badge/Railway-rooms-65efdb?style=for-the-badge&amp;logo=railway" alt="Railway rooms">
</p>

[![The Giborei Israel start screen overlooking the tree-lined courtyard in Kfar Saba](docs/images/courtyard.png)](https://courtyard-tag.vercel.app/)

The park is based on neighborhood photos and a hand-drawn plan. The shortcuts are pure invention: follow the mint chevrons onto a street circuit, or take one of six lifts to the apartments above Sky Court.

## 🎮 Pick a game

| Mode | How to play |
| :--- | :--- |
| **Solo** | Tag 10 of 16 bots before you lose all four shield cells. Tag a charging bot to cancel its pulse and recover a cell. |
| **Co-op** | Share the 10-tag goal with friends. The bots don't fire back here. |
| **Versus** | Start in Sky Court. First to seven knockouts wins, whether you stay upstairs or take the fight to the park. |
| **Explore the park** | Skip the tags. Walk the paths, find a lift or take the 1985 Citroën BX for a spin. |

**Playing together?** [Open the game](https://courtyard-tag.vercel.app/), choose **Create room**, then **Co-op** or **Versus**. Send the complete invitation privately to up to three friends. Each seat gets a different character: Earl, Victor, Noa or Rafi. Press **T** for room chat.

## 📸 Around the neighborhood

| **The park** · First tag of the round | **Street loop** · Approaching a speed pad |
| :---: | :---: |
| ![Earl tags a hovering bot among the courtyard trees and pigeons](docs/images/solo.png) | ![Driving the Citroën BX toward mint chevrons on the street](docs/images/street-loop.png) |
| **Sky Court** · Two-player Versus | **Cards** · Earl and the crowned pigeon |
| ![View across the apartment galleries at the start of a Versus match](docs/images/sky-court.png) | ![Earl's illustrated Hebrew trading card in the five-card album](docs/images/album.png) |

### 🕹️ First lap

- **On foot:** Move with **WASD**, sprint with **Shift**, jump with **Space** and look with the mouse or arrow keys. Crouch with **X** or crawl with **V** to get behind cover.
- **Light tag:** Press **E** to draw, **click** or press **F** to fire, and hold **right-click** or **Z** to focus. Walk over gear, then select a slot with **1–5**.
- **Getting around:** Press **Q** near a lift or car. At the wheel, use **W/S** to accelerate or reverse, **A/D** to steer and **Space** to brake. Hold **Space** while steering at speed for a handbrake drift. Aim with the mouse and **click** to shoot out of the window.
- **Tank:** A Merkava waits on the citrus market street. It pivots on its tracks, its turret follows your aim and its 120 mm shells wreck cars. Only bazooka missiles hurt it, and it takes five.
- **On touchscreens:** Push the left pad farther to sprint, swipe to look, and hold and drag the gold button to aim and fire.
- **Graphics:** Desktop GPUs start on High, with reflections, soft shadows, haze and motion blur. Phones, tablets and software renderers start on Low. Switch levels with **Graphics** under Controls or in the pause menu.

See the [player and hosting guide](courtyard/HOSTING.txt) for pickups, traps, car damage and LAN play.

## 🚀 Run locally

Use **Node.js 22+**, npm, the **`zip` command** (Info-ZIP) on your `PATH`, and a browser with **WebGL 2**. The repository includes the game-ready art. No Blender installation, account or environment file is needed.

```sh
cd courtyard
npm ci
npm run build
npm start
```

Open [127.0.0.1:8080](http://127.0.0.1:8080). To try multiplayer on one computer, create a room and open its invitation in another tab. For a trusted LAN, stop the server and run `npm start -- --lan`, then create the room from the printed network address.

**Going offline?** Open `Giborei_Israel.html` from the repository root after building. Solo, free walk and the five-card album work without a server. The build also produces `Giborei_Israel_Host.zip` for self-hosting and `Giborei_Israel_Online.zip` for split deployment.

## 🧩 Tech stack & room architecture

**🎨 Three.js** renders the Blender scenes. **🎵 Web Audio** plays the adaptive score. **📦 esbuild** bundles the JavaScript, and **Node.js + `ws`** run private rooms. The same `world.mjs` simulation runs in the browser for offline play and on the server for multiplayer.

```mermaid
flowchart LR
    HTML["Standalone HTML"] --> Browser["Browser · Three.js"]
    Site["Local host or Vercel"] --> Browser
    Browser -->|Solo or free walk| Local["Local simulation"]
    Browser -->|Player input · /play| Room["Node.js room · local host or Railway"]
    Room -->|World snapshots and chat| Browser
```

Rooms live in memory. A dropped connection holds the player's seat for **20 seconds**. Restarting the server clears rooms and invitations, so deploy matching client and server builds **between matches** and refresh open tabs.

### ⚙️ Environment variables

| Name | Purpose |
| :--- | :--- |
| `HOST` | Network interface the Node server listens on. |
| `PORT` | Listening port for HTTP and WebSocket traffic. |
| `PUBLIC_ORIGIN` | HTTPS website origin accepted by the room server. Required for the rooms-only service. |
| `ROOM_HOST_CODE` | Optional server-only code restricting room creation on the rooms-only service. Never include it in the client or invitation. |
| `RAILWAY_ORIGIN` | HTTPS origin of the room service, used at Vercel build time to set the WebSocket endpoint. |

For a Git-linked site, follow the [Vercel build settings](courtyard/BUILD.txt). Deploy the matching [Railway service separately](courtyard/online/START-HERE.txt). Publish only the web output, never the source tree or the entire `.build` directory.

## 🗂️ Project structure

```text
courtyard/
├── shell.html, style.css       Menus, HUD and touch controls
├── game.mjs, view.mjs          Browser game loop and 3D rendering
├── graphics.mjs                High and Low graphics: sky, surfaces and post effects
├── motion.mjs, music.mjs       Animation and soundtrack
├── world.mjs                   Shared movement, collisions and scoring
├── serve.mjs, rooms.mjs        HTTP host and WebSocket rooms
├── park.py, cast.py            Blender scene and character tools
├── .build/                     Tracked game assets and local build outputs
├── build.mjs                   Offline HTML and release archives
└── online/                     Vercel and Railway packaging
```

## 🤝 Contributing

Keep the mapped park faithful to the references. Use the street loop or Sky Court for invented obstacles. For changes to the scenery or cast, start with the [art rebuild notes](courtyard/BUILD.txt).

Run these from `courtyard/` after rebuilding. The browser suite also needs Chrome (or Playwright's matching Chromium), `unzip` and OpenSSL. Keep `.build/checks/` private: traces can contain temporary invitations.

```sh
npm test              # Shared game rules and room integration
npm run test:browser  # Offline, touch and multiplayer scenarios
```

**License:** This repository does not specify a project license. The build includes third-party notices in the standalone HTML and host package.
