# Using Flower Care

[Back to the README](../README.md)

## Connect and read

1. Open [Flower Care](https://flower-care.ravensberg.org/) over **HTTPS**, or use
   localhost during development.
2. Place the metal probe in the root zone about halfway between the stem and
   pot edge, avoiding the stem and thick roots. Insert at least two-thirds of
   the metal probe, leaving the plastic head above soil and exposed to the
   plant's light. Moisten hard or dry soil first; do not force the probe.
3. Enable Bluetooth and allow the browser's Bluetooth permissions. Keep the
   sensor nearby and close other apps connected to it.
4. Choose **Connect sensor**, then select a device named `Flower care`,
   `Flower Care`, or beginning with `HHCC` in the browser picker.
5. Read temperature, light, soil moisture, conductivity, and battery.
   **Refresh** takes another snapshot. **Disconnect** releases the probe.
6. After a disconnect, **Reconnect** connects to the same sensor and takes a new
   reading without reopening the picker. **Choose sensor** opens the picker.

Readings are snapshots, not continuous monitoring. After disconnecting, the
last reading remains visibly labeled with its timestamp. Zero moisture or
conductivity is a real decoded value, not missing data. Check soil contact and
placement before interpreting it. Conductivity measures dissolved salts and is
not a plant-specific fertilizer recommendation.

## Plants and local history

You can use multiple probes sequentially: choose a different sensor in the
browser picker, then save it as a new plant or explicitly associate it with an
existing plant. Give plants local labels to distinguish probes with the same
advertised name. Only the selected probe is connected and read; the app does not
monitor multiple probes simultaneously or sample in the background. Each
plant's saved history remains separate.

Name a new plant when saving its first reading, or edit its name later in the
history section. That browser-local name appears in Flower Care's connection
status, reading timestamp, and history selector. The Bluetooth picker is owned
by the browser or operating system and may still show a MAC address or another
device name; Flower Care cannot change that name on the sensor.

Choose a new plant or explicitly associate an unfamiliar sensor with an
existing plant before its readings are saved. Similarly named sensors remain
separate unless you choose to associate them.

When a sensor moves to a different plant, choose that plant under **Plant to
edit**, then **Clear history**. A confirmation dialog shows how many snapshots
will be removed; **Cancel** or Escape keeps everything. Clearing permanently
removes only that plant's saved snapshots from this browser. There is no undo
or backup. The plant's name and its sensor association stay, so new readings
from the same sensor keep saving there without asking again. Snapshots taken
before the clear, such as a late battery update or readings still waiting in
another tab, are not saved back. Update the name afterwards if the sensor now
monitors a different plant. Other plants are not affected.

Select plants to overlay their snapshots on four stacked graphs: soil moisture
(%), temperature (°C), light (lux), and soil conductivity (µS/cm). Each graph
has its own labeled value scale, with plant colors and legends shared across
graphs. Value axes use evenly spaced, rounded steps chosen per measurement, and
the time axis marks round times or dates while each point sits at its actual
timestamp. The 7-day, 30-day, and all-history filters apply to all graphs,
statistics, and the exact-reading table.

Hover, focus with the keyboard, or tap a point for its date and value. Lines
connect actual saved snapshots, not continuous measurements; a single snapshot
appears as one point. No plant-specific recommended thresholds are shown. The
table retains every selected plant's reading in All history, including battery.

## Paired is not connected

Chromium's picker shows **Paired** when this site already has permission to use
a sensor. It does not show that a Bluetooth connection is open. A connection
(GATT link) is separate and can end while the permission remains.

The app does not close the connection after a successful read. Opening **Choose
sensor** leaves the current connection open; cancelling the picker keeps that
sensor connected. Selecting a replacement releases the old connection and tries
the selected sensor. **Disconnect** releases the current connection, and the
page also releases it when it closes. If the link ends before a reading, the app
reports an unexpected disconnect. After a successful reading, it notes that in
the setup tested, a disconnect shortly afterward can be expected with some Flower
Care sensors. This does not establish why a particular connection ended. The
browser does not tell the app the cause, and the app never reconnects by itself.

Reconnect works until the page is closed or reloaded. After that, choose the
sensor again. The app identifies a sensor by the browser's `BluetoothDevice.id`,
not its advertised name. That ID is specific to this site and is not a hardware
address. Chromium can assign a new one after a browser restart or permission
reset.

## Compatibility

Use a Web Bluetooth-capable Chrome or Edge browser on Windows, macOS, or
Android with a working Bluetooth adapter. OS and browser policies can still
block access. Linux support depends on browser/platform configuration.
Safari, Firefox, and iPhone/iPad browsers do not provide the required Web
Bluetooth API. Installing this PWA does not remove that limitation.
See [Web Bluetooth browser compatibility](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API#browser_compatibility).

Bluetooth requires a secure context (HTTPS, with a localhost exception) and an
explicit user gesture to choose a sensor. Selection always stays in the
browser's picker.

The original browser prototype was verified with a real Flower Care probe.
Raw Bluetooth payloads were **not** captured. Compatibility with every Mi Flora
variant, firmware, or other plant sensor is not guaranteed. See the
[protocol notes](development.md#sensor-protocol) for the supported GATT service.

## Privacy and storage

Readings are saved locally in this browser on this device for this site, not
uploaded or stored on a server. Other browsers, devices, and site origins do
not share them. Clearing browser storage or using private browsing can erase
records. There is no account, backend, hub, analytics, or cloud sensor storage.
The host still receives normal site requests.

Bluetooth permissions and browser-provided device IDs can change; when an
unfamiliar ID appears, verify the physical sensor before choosing an existing
plant or saving it as a new one. Pending readings remain only in the open tab
until that choice succeeds. Safe history updates require the browser's Web
Locks API; if it is unavailable, the app reports the error and keeps unsaved
readings in the open tab. Sensor data is not placed in the offline cache.
No background Bluetooth activity or automatic reconnection is used.

## Install and offline use

Use the browser's install-app menu, or the Install button when offered.
After the service worker controls the page and the app confirms that its shell
is ready, it can open offline and take Bluetooth readings on supported browsers.
First use needs internet access. A page left open during an update keeps its
existing app version; close all app tabs/windows and reopen to activate a
downloaded update. Bluetooth permissions and connections may need to be granted
again.

Worker update checks and precache downloads bypass the browser's HTTP cache.
Updates deliberately do not force activation or reload an open page, which
would interrupt a live Bluetooth connection. The entire local shell must
cache successfully before installation completes; sensor readings and
external resources are never runtime-cached.
