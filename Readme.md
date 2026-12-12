# 🛰️ NTRIP Mount Point Finder

A web-based tool to find the nearest NTRIP mount point based on your current location, supporting multiple NTRIP networks.

## 🔗 Live Demo

Try it now: [NTRIP Mount Point Finder](https://danielmroczek.github.io/nearest-mountpoint/)

## 🎯 Features

- 📍 Automatic geolocation detection with fallback to GeoIP
- 🌐 Support for multiple NTRIP networks:
  - ASG-EUPOS (Poland)
  - RTK2Go (Global)
  - VRSNet RTK (Poland, single-station RTK: north and south casters)
  - Easily extendable to other networks
- 🗺️ Finds the closest RTCM 3.2 mount point from selected network
- 📋 One-click copy for mount point names
- 📊 Table view of all available mount points sorted by distance
- 🔍 Distance calculation for each mount point
- 🌍 Automatic language selection based on location
- 🌓 Dark/Light theme support
- 📱 Responsive design
- 🔄 Retry functionality for failed location attempts
- 📍 Location method indicator (GPS/GeoIP)

## 🛠️ Tech Stack

- Pure JavaScript
- HTML5 Geolocation API
- CSS3 with CSS Variables
- Modular code structure with separate components
- Multi-language support with automatic region detection

## 🚀 Getting Started

1. Clone the repository
2. Run `make install` to update mount point data
3. Open `index.html` in your browser
4. Allow location access when prompted
5. Select your preferred NTRIP network from the dropdown menu

## 🛠️ Development Requirements

- Node.js
- Make
- No additional npm dependencies required

## 🔧 CLI options

```bash
# Fetch mount points from all configured networks and save them
node ./src/getMountsFromNetworks.js

# Limit the run to a single network
node ./src/getMountsFromNetworks.js --network=RTK2Go

# Check connectivity and parsing without writing any files
make dry-run
node ./src/getMountsFromNetworks.js --dry-run
```

## 📝 Note

This tool works with multiple NTRIP Caster networks including Polish ASG-EUPOS, global RTK2Go and VRSNet RTK single-station casters. Mount point data is stored locally in JSON format. Only source tables that expose single base stations (RTK) are included, not network/VRS (RTN) solutions.

Source tables are requested the way NTRIP caster networks serve them: an HTTP/0.9-style NTRIP v1 request (`GET / HTTP/1.0`, response status line without an HTTP version, e.g. `SOURCETABLE 200 OK`). No `Ntrip-Version` header is sent, because some casters (e.g. RTK2Go) reject it with `400 Bad Request`.

The application can be easily extended to work with different Caster networks by adding a new network configuration and corresponding mount point data file.

## 📄 License

MIT License
