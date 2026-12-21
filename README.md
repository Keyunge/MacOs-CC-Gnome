# macOS Control Center for GNOME

A GNOME Shell extension inspired by macOS Control Center. It brings compact controls, rounded cards, translucent surfaces, and a customizable top panel to the GNOME desktop.

> This project is an independent community extension and is not affiliated with Apple.

## Highlights

- **Control Center:** quick access to Wi-Fi, Bluetooth, battery, Focus, AirDrop, display brightness, sound, media playback, and other available controls.
- **Now Playing:** album artwork, readable track and artist details, and working previous, play/pause, and next controls through MPRIS-compatible players.
- **Customizable layout:** hide built-in controls and add GNOME Quick Settings, including controls supplied by other extensions.
- **Notification Center:** a macOS-style drawer that shows notifications and a 15-second banner.
- **Desktop widgets (beta):** optional Liquid Glass widgets for the desktop (clock, calendar, weather, music, photos, batteries and more).
- **Blur My Shell integration:** the Control Center, its status menus and Spotlight opt into Blur My Shell's popup blur, so the blur, its Liquid Glass pipeline and its strength are configured in Blur My Shell. Without Blur My Shell the extension uses GNOME Shell's plain blur.
- **Spotlight and panel options:** configure shortcuts, panel icons, spacing, and clock preferences.
- **Light and dark styling:** adapt glass surfaces and contrast to the selected appearance.

## Requirements

- GNOME Shell 45 or newer (the extension metadata currently declares support through GNOME Shell 51).
- A GNOME desktop session.
- [Blur My Shell](https://github.com/aunetx/blur-my-shell) (optional but recommended) for the Control Center and Spotlight blur; without it GNOME Shell's plain blur is used.
- Optional system services and hardware for controls such as Wi-Fi, Bluetooth, battery, and screen capture.
- An MPRIS-compatible media player for Now Playing controls.

## Install from source

Open a terminal and run:

```bash
git clone https://github.com/Keyunge/MacOs-CC-Gnome.git
cd MacOs-CC-Gnome
mkdir -p ~/.local/share/gnome-shell/extensions/macos-control-center@keyunge.dev
cp -a . ~/.local/share/gnome-shell/extensions/macos-control-center@keyunge.dev/
glib-compile-schemas ~/.local/share/gnome-shell/extensions/macos-control-center@keyunge.dev/schemas/
gnome-extensions enable macos-control-center@keyunge.dev
```

Log out and sign in again to load the extension. On an X11 session, you can also restart GNOME Shell with `Alt`+`F2`, enter `r`, and press `Enter`. The `Alt`+`F2` restart is not available in Wayland sessions; log out and sign in instead.

Open the settings window with:

```bash
gnome-extensions prefs macos-control-center@keyunge.dev
```

To update a source installation, pull the latest changes in the repository, copy the updated files into the extension directory, compile the schemas again, then reload GNOME Shell or sign in again.

## Install the latest release

Download and run the installer from the repository:

```bash
curl -fL https://raw.githubusercontent.com/Keyunge/MacOs-CC-Gnome/main/install.sh -o install.sh
bash install.sh
```

The installer downloads the extension ZIP from the selected GitHub release, checks that it is the expected extension, installs it, and enables it. To install a specific version, pass its tag, for example `bash install.sh v6.0.1-beta`. Sign out and back in on Wayland to load the updated extension.

## Configure

Open the extension preferences to configure the panel clock and icon spacing, shortcuts, control visibility, and the Blur My Shell integration. Blur and its Liquid Glass pipeline are tuned in Blur My Shell itself. Available options depend on the running GNOME Shell version and installed extensions.

You can arrange supported controls from Control Center's **Edit Controls** view. Third-party controls appear when their extension exposes them through GNOME Quick Settings.

## Recent updates

- Added the Notification Center drawer and the 15-second notification banner.
- Added optional desktop Liquid Glass widgets (beta).
- Improved GNOME 50/51 compatibility for the glass shader.
- Refined the Now Playing card: larger album artwork, improved track and artist readability, and transport controls positioned to match the compact card layout.
- Improved Quick Settings adoption so compatible GNOME and third-party controls can appear in Control Center.
- Kept only the dedicated Wi-Fi and Bluetooth menus plus active Caffeine in the panel; Airplane Mode switches the Wi-Fi glyph without adding another button.
- Blur is now always provided by Blur My Shell when it is running, including Spotlight and the status menus.


## Screenshots

### Control Center
- Dark:<img width="1366" height="768" alt="Captura desde 2026-12-20 19-01-57" src="https://github.com/user-attachments/assets/8ddce9d8-98a7-4cfb-be2c-948f8a2b2f2e" />


- light: <img width="1366" height="768" alt="Captura desde 2026-12-20 19-03-02" src="https://github.com/user-attachments/assets/98707a17-f5e3-4fe3-b11e-3e0750cd2df5" />

- subpage control center:

 <img width="331" height="602" alt="imagen" src="https://github.com/user-attachments/assets/a375c4a1-1a94-4aee-aaa5-e691bbc9330d" />

<img width="357" height="349" alt="imagen" src="https://github.com/user-attachments/assets/3c531774-7b4e-4b7b-8203-11240ee84ea7" />

<img width="357" height="437" alt="imagen" src="https://github.com/user-attachments/assets/827fcdd1-a5bf-4613-b53e-72d1b45efa37" />

<img width="319" height="441" alt="imagen" src="https://github.com/user-attachments/assets/3c5319a2-a82a-4dea-b43f-4b305c7eefed" />

- Notifications center:

<img width="380" height="566" alt="imagen" src="https://github.com/user-attachments/assets/8a10b35b-95bb-4474-824e-50a52f15f6d0" />




### Spotlight

![Spotlight icon positioning]: <img width="1366" height="768" alt="Captura desde 2026-12-15 10-28-58" src="https://github.com/user-attachments/assets/536f6190-657e-4e70-bd71-e58b19ecb095" />


### Quick Settings integration

![GNOME Quick Settings controls]: <img width="381" height="534" alt="Captura desde 2026-12-20 19-04-36" src="https://github.com/user-attachments/assets/8a34351f-e655-4e11-853d-5074f198934f" />


### Blur My Shell dock support

Dash2Dock Animated and Glide Dock examples (blurred by Blur My Shell):
<img width="787" height="199" alt="imagen" src="https://github.com/user-attachments/assets/9763303a-c11b-4a74-8996-4aa7d369ea83" />

<img width="793" height="107" alt="imagen" src="https://github.com/user-attachments/assets/ba21cd23-53c0-4067-b5f1-53eda169671f" />


## Related projects

- [Blur my Shell](https://github.com/aunetx/blur-my-shell)
- [Dash2Dock Animated](https://extensions.gnome.org/extension/4994/dash2dock-lite/)
- [Glide Dock](https://github.com/bquangthien25-hub/GlideDock)
- [LocalSend](https://localsend.org/) and [Blip](https://blip.net/) can be used for AirDrop-style file sharing between devices.

## License

See [lg/README.md](lg/README.md) and the included license files for licensing information about the bundled helpers and third-party assets. Check the repository for the extension's license.
