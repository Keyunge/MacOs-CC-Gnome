# macOS Control Center for GNOME

A GNOME Shell extension inspired by macOS Control Center. It brings compact controls, rounded cards, translucent surfaces, and a customizable top panel to the GNOME desktop.

> This project is an independent community extension and is not affiliated with Apple.

## Highlights

- **Control Center:** quick access to Wi-Fi, Bluetooth, battery, Focus, AirDrop, display brightness, sound, media playback, and other available controls.
- **Now Playing:** album artwork, readable track and artist details, and working previous, play/pause, and next controls through MPRIS-compatible players.
- **Customizable layout:** hide built-in controls and add GNOME Quick Settings, including controls supplied by other extensions.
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

## Install the latest beta 6.0.1 release

Download and run the release installer:

```bash
curl -fL https://github.com/Keyunge/MacOs-CC-Gnome/releases/latest/download/install.sh -o install.sh
bash install.sh
```

To install a specific stable version, pass its tag to the installer, for example `bash install.sh v6.0.0`. The installer downloads and verifies the extension bundle, installs it with `gnome-extensions`, and enables it. Sign out and back in on Wayland to load the updated extension.

## Configure

Open the extension preferences to configure the panel clock and icon spacing, shortcuts, control visibility, and the Blur My Shell integration. Blur and its Liquid Glass pipeline are tuned in Blur My Shell itself. Available options depend on the running GNOME Shell version and installed extensions.

You can arrange supported controls from Control Center's **Edit Controls** view. Third-party controls appear when their extension exposes them through GNOME Quick Settings.

## Recent updates

- Refined the Now Playing card: larger album artwork, improved track and artist readability, and transport controls positioned to match the compact card layout.
- Added rounded, consistent built-in controls and improved interaction feedback and motion.
- Improved Quick Settings adoption so compatible GNOME and third-party controls can appear in Control Center.
- Kept only the dedicated Wi-Fi and Bluetooth menus plus active Caffeine in the panel; Airplane Mode switches the Wi-Fi glyph without adding another button.
- Kept GNOME's native clock/date menu at the far-right of the normal panel and Quick Settings hidden while the extension owns the panel.
- Blur is now always provided by Blur My Shell when it is running, including Spotlight and the status menus; the extension no longer ships its own Liquid Glass renderer.
- Fixed a startup crash ("Unsupported type void, deriving from fundamental void") caused by a GNOME Rounded Blur typelib built against a different libmutter-clutter.
- Improved light and dark appearance handling for clearer text, icons, and surfaces.


## Screenshots

### Control Center
- Dark: <img width="313" height="506" alt="imagen" src="https://github.com/user-attachments/assets/cf29016e-9a31-47f9-ae59-758f54e159f4" />
- light: <img width="1366" height="768" alt="imagen" src="https://github.com/user-attachments/assets/7b72c312-5775-4cd3-a5ed-901ecd7c6e26" />




### Spotlight

![Spotlight icon positioning](https://github.com/user-attachments/assets/0c6cfc07-c603-416a-9904-ea5b44afab2b)

### Quick Settings integration

![GNOME Quick Settings controls](https://github.com/user-attachments/assets/212e497f-b242-4e4b-ab73-f3a0e607ff84)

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
