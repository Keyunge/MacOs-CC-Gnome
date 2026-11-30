# macOS Control Center for GNOME

A GNOME Shell extension inspired by macOS Control Center. It brings compact controls, rounded cards, translucent surfaces, and a customizable top panel to the GNOME desktop.

> This project is an independent community extension and is not affiliated with Apple.

## Highlights

- **Control Center:** quick access to Wi-Fi, Bluetooth, battery, Focus, AirDrop, display brightness, sound, media playback, and other available controls.
- **Now Playing:** album artwork, readable track and artist details, and working previous, play/pause, and next controls through MPRIS-compatible players.
- **Customizable layout:** hide built-in controls and add GNOME Quick Settings, including controls supplied by other extensions.
- **Liquid Glass:** tune blur, saturation, and Clear or Tinted surfaces for the Control Center, menus, Spotlight, and supported docks.
- **Blur my Shell integration:** let Blur my Shell provide popup blur while Clear mode keeps backdrop saturation. Dash2Dock Animated and Glide Dock can use this extension's Liquid Glass renderer as a compatibility fallback.
- **Spotlight and panel options:** configure shortcuts, panel icons, spacing, and clock preferences.
- **Light and dark styling:** adapt glass surfaces and contrast to the selected appearance.

## Requirements

- GNOME Shell 45 or newer (the extension metadata currently declares support through GNOME Shell 51).
- A GNOME desktop session.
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

## Configure

Open the extension preferences to configure the panel clock and icon spacing, shortcuts, control visibility, Liquid Glass, and Blur my Shell integration. Available options depend on the running GNOME Shell version and installed extensions.

You can arrange supported controls from Control Center's **Edit Controls** view. Third-party controls appear when their extension exposes them through GNOME Quick Settings.

## Recent updates

- Refined the Now Playing card: larger album artwork, improved track and artist readability, and transport controls positioned to match the compact card layout.
- Added rounded, consistent built-in controls and improved interaction feedback and motion.
- Improved Quick Settings adoption so compatible GNOME and third-party controls can appear in Control Center.
- Replaced GNOME's separate top-panel Quick Settings button with this Control Center while keeping compatible toggles available inside it.
- Added top-panel indicators for active Quick Settings, including third-party toggles such as Caffeine, Mosaic, and Airplane Mode, with Caffeine and airplane icons adapting to the panel's light or dark text. Focus and Night Light stay in Quick Settings without extra panel icons.
- Kept Screen Mirroring in Control Center, kept battery power-profile icons out of the top panel, and pinned the clock to the far-right panel position.
- Extended Follow BMS to Spotlight, including switching blur providers while Spotlight is open.
- Spotlight keeps its own surface under Blur my Shell and chooses light or dark text from the backdrop behind it.
- Improved native Liquid Glass behavior across Control Center, Spotlight, status menus, and compatible docks.
- Clear Control Center glass now keeps more of the wallpaper's original color. Backdrop saturation also works when Blur my Shell provides the blur.
- Control Center text, icons and fallback cards now follow the brightness behind the menu, read continuously with Shell.Screenshot. The adaptive foreground applies only inside Control Center; the Wi-Fi, Bluetooth and battery panel menus keep their existing palette behavior.
- Wack Sonoma's lock screen stays free of this extension's Liquid Glass layer.
- Every glyph in the menu has a dark twin where it needs one (adopted Quick Settings icons follow the foreground as symbolic icons), and a switched-on function is marked by its blue icon, not by a blue tile behind it.
- Spotlight hands its surfaces to Blur my Shell again on every open, so the opt-in is picked up even when the overlay was first scanned while hidden. Its fill is now cleared under Blur my Shell, because that extension paints its own material over the opt-in surface and any fill on top of it hides the blur; only the glass edge is kept, and one line per open in the journal reports which surfaces were blurred and whether their blur sits below the overlay.


## Screenshots

### Control Center
- Dark: <img width="313" height="506" alt="imagen" src="https://github.com/user-attachments/assets/cf29016e-9a31-47f9-ae59-758f54e159f4" />
- light: <img width="338" height="516" alt="imagen" src="https://github.com/user-attachments/assets/b21206c0-fecc-47a5-8030-8d802f327170" />



### Spotlight

![Spotlight icon positioning](https://github.com/user-attachments/assets/0c6cfc07-c603-416a-9904-ea5b44afab2b)

### Quick Settings integration

![GNOME Quick Settings controls](https://github.com/user-attachments/assets/212e497f-b242-4e4b-ab73-f3a0e607ff84)

### Liquid Glass dock support

Dash2Dock Animated and Glide Dock examples:

![Liquid Glass dock support](https://github.com/user-attachments/assets/3fb566fd-a965-48c2-929e-15c3f9f435c1)

## Related projects

- [Blur my Shell](https://github.com/aunetx/blur-my-shell)
- [Dash2Dock Animated](https://extensions.gnome.org/extension/4994/dash2dock-lite/)
- [Glide Dock](https://github.com/bquangthien25-hub/GlideDock)
- [LocalSend](https://localsend.org/) and [Blip](https://blip.net/) can be used for AirDrop-style file sharing between devices.

## License

See [lg/README.md](lg/README.md) and the included license files for licensing information about bundled Liquid Glass components and third-party assets. Check the repository for the extension's license.
