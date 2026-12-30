# Chaos Engine 2 player

A web page that plays the Amiga AGA version of The Chaos Engine 2 on iPhone and iPad, full screen, with touch controls.

**The game is not included.** Choose your own WHDLoad copy (`ChaosEngine2_…_AGA_….lha`, or a `.zip` that holds it). It stays on your device.

## Graphics

| Mode | Picture | Motion |
|---|---|---|
| Classic | the Amiga's pixels and colours | 25 redraws a second, as made |
| HD | edges smoothed at 4 times the size (xBR) | up to 60 a second |
| Enhanced | HD with richer colours, lamplight, shadows and glowing shots | up to 60 a second |

`motion.js` makes the pictures between the game's own. The game works out positions two redraws before it shows them, so the places it uses are the game's own, and there is no added delay. The drawings of each step of a walk are the original ones. If Enhanced slows a device down, the page shows HD instead.

## Controls

| | Touch | Keyboard | Gamepad |
|---|---|---|---|
| Walk | slide on the left side | arrows or WASD | stick or D-pad |
| Fire | Fire | Z, Space or Enter | A or RT |
| Use the special item | Special | X | B, X or LT |
| Next special item | Swap | C | Y, LB or RB |
| Pause | Pause | Esc | Start |

A second gamepad plays player 2.

## Pause menu

- Lives: infinite unless you turn it off
- Invincible, unlimited ammo: off unless you turn them on
- View: both players, or player 1 alone and larger
- Save my place, and go back to it

## Run it locally

    python3 -m http.server 8000

## Licences

- `ejs/`: [EmulatorJS](https://github.com/EmulatorJS/EmulatorJS) 4.2.3, GPL-3.0
- `core/`: [PUAE](https://github.com/EmulatorJS/libretro-uae), GPL-2.0, rebuilt as described in [amiga-pocket-player](https://github.com/asifsatt/amiga-pocket-player)
- `screen.js`: from [xenon2-ios-web](https://github.com/asifsatt/xenon2-ios-web), GPL-3.0
- Everything else: GPL-3.0

The Chaos Engine 2 belongs to its owners. This project is not connected with them.
