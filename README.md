# macOS Control Center for GNOME

A GNOME Shell extension inspired by macOS Control Center. It brings compact controls, rounded cards, translucent surfaces, and a customizable top panel to the GNOME desktop.

> This project is an independent community extension and is not affiliated with Apple.

## Highlights

- **Control Center:** Quick access to Wi-Fi, Bluetooth, battery, Focus, AirDrop, display brightness, sound, media playback, screen capture, timer, and other available controls.
- **Now Playing:** Album artwork, readable track and artist details, and working previous, play/pause, and next controls through MPRIS-compatible players.
- **Customizable layout:** Hide built-in controls and adopt GNOME Quick Settings, including controls supplied by third-party extensions.
- **Notification Center:** A macOS-style notification drawer paired with a 15-second banner.
- **Desktop widgets (beta):** Optional Liquid Glass widgets for the desktop (clock, calendar, weather, music, photos, batteries, and more).
- **Blur My Shell integration:** Control Center, status menus, and Spotlight opt into Blur My Shell's popup blur and Liquid Glass pipeline. Without Blur My Shell, the extension falls back to GNOME Shell's built-in blur.
- **Spotlight & panel options:** Configure shortcuts, panel icons, spacing, and clock preferences.
- **Light & dark styling:** Automatically adapts glass surfaces and contrast to the active system appearance.

## Requirements

- GNOME Shell 45–51 (as declared in `metadata.json`).
- A GNOME desktop session.
- [Blur My Shell](https://github.com/aunetx/blur-my-shell) (optional, recommended for Control Center, status menu, and Spotlight blur).
- Optional system services and hardware for Wi-Fi, Bluetooth, battery, and screen capture controls.
- An MPRIS-compatible media player for Now Playing controls.

## Installation

### Latest release (recommended)

Download and run the release installer:

```bash
curl -fL https://raw.githubusercontent.com/Keyunge/MacOs-CC-Gnome/main/install.sh -o install.sh
bash install.sh
```

The installer downloads the release archive, verifies the extension metadata, installs it, and enables it. To install a specific tag, pass it as an argument (for example, `bash install.sh v6.0.1-beta`). On Wayland, log out and sign back in to load the extension.

### From source

```bash
git clone https://github.com/Keyunge/MacOs-CC-Gnome.git
cd MacOs-CC-Gnome
mkdir -p ~/.local/share/gnome-shell/extensions/macos-control-center@keyunge.dev
cp -a . ~/.local/share/gnome-shell/extensions/macos-control-center@keyunge.dev/
glib-compile-schemas ~/.local/share/gnome-shell/extensions/macos-control-center@keyunge.dev/schemas/
gnome-extensions enable macos-control-center@keyunge.dev
```

Log out and sign back in to load the extension. On X11, you can also press `Alt+F2`, enter `r`, and press `Enter` (not available on Wayland).

To update a source installation, pull the latest changes, copy the updated files into the extension directory, recompile the schemas, and reload GNOME Shell or sign out and back in.

## Configuration

Open the extension preferences window with:

```bash
gnome-extensions prefs macos-control-center@keyunge.dev
```

From preferences you can configure the panel clock, icon spacing, shortcuts, control visibility, and Blur My Shell integration (blur strength and the Liquid Glass pipeline are tuned directly in Blur My Shell).

You can also arrange supported controls from Control Center's **Edit Controls** view. Third-party controls appear when their extension exposes them through GNOME Quick Settings.

## Recent Updates

- Added the Notification Center drawer and 15-second notification banner.
- Added optional desktop Liquid Glass widgets (beta).
- Improved GNOME 50/51 compatibility for the glass shader.
- Refined the Now Playing card with larger album artwork, clearer track/artist text, and compact transport controls.
- Improved Quick Settings adoption for GNOME and third-party controls.
- Kept only the dedicated Wi-Fi and Bluetooth menus plus active Caffeine in the panel; Airplane Mode switches the Wi-Fi glyph without adding an extra button.
- Unified blur rendering through Blur My Shell across Control Center, Spotlight, and status menus when available.

## Screenshots

### Control Center

| Dark | Light |
| :---: | :---: |
| <img width="340" alt="Control Center Dark" src="https://github.com/user-attachments/assets/b65a8f47-0c14-4708-9a93-510b7ec779ae" /> | <img width="340" alt="Control Center Light" src="https://github.com/user-attachments/assets/5b902054-ecc3-4798-aee9-0b17b2903f1e" /> |

### Control Center Subpages

| | |
| :---: | :---: |
| <img width="320" alt="Control Center Subpage 1" src="https://github.com/user-attachments/assets/a375c4a1-1a94-4aee-aaa5-e691bbc9330d" /> | <img width="320" alt="Control Center Subpage 2" src="https://github.com/user-attachments/assets/3c531774-7b4e-4b7b-8203-11240ee84ea7" /> |
| <img width="320" alt="Control Center Subpage 3" src="https://github.com/user-attachments/assets/827fcdd1-a5bf-4613-b53e-72d1b45efa37" /> | <img width="320" alt="Control Center Subpage 4" src="https://github.com/user-attachments/assets/3c5319a2-a82a-4dea-b43f-4b305c7eefed" /> |

### Notification Center & Quick Settings

| Notification Center | GNOME Quick Settings Integration |
| :---: | :---: |
| <img width="360" alt="Notification Center" src="https://github.com/user-attachments/assets/8a10b35b-95bb-4474-824e-50a52f15f6d0" /> | <img width="360" alt="GNOME Quick Settings controls" src="https://github.com/user-attachments/assets/8a34351f-e655-4e11-853d-5074f198934f" /> |

### Spotlight

<img width="900" alt="Spotlight icon positioning" src="https://github.com/user-attachments/assets/536f6190-657e-4e70-bd71-e58b19ecb095" />

### Blur My Shell Dock Support

Dash2Dock Animated and Glide Dock examples (blurred by Blur My Shell):

<img width="787" alt="Blur My Shell dock example 1" src="https://github.com/user-attachments/assets/9763303a-c11b-4a74-8996-4aa7d369ea83" />

<img width="793" alt="Blur My Shell dock example 2" src="https://github.com/user-attachments/assets/ba21cd23-53c0-4067-b5f1-53eda169671f" />

## Related Projects

- [Blur My Shell](https://github.com/aunetx/blur-my-shell)
- [Dash2Dock Animated](https://extensions.gnome.org/extension/4994/dash2dock-lite/)
- [Glide Dock](https://github.com/bquangthien25-hub/GlideDock)
- [LocalSend](https://localsend.org/) and [Blip](https://blip.net/) for AirDrop-style file sharing between devices.

## License

See [lg/README.md](lg/README.md) and the included license files for licensing details on bundled helpers and third-party assets.
