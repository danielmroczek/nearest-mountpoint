import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";
import { parseCommandLineArgs, generateSafeFilename } from "./lib/cli.js";
import { processMountPoints } from "./lib/mounts.js";
import { fetchUrl } from "./lib/net.js";
import { parseNtripSourceTable } from "./lib/ntrip.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function showDryRunResults(network, mountPoints) {
  console.log(`\n--- Network: ${network.name} ---`);
  console.log(`URL: ${network.url}`);
  console.log(`Total mount points: ${mountPoints.length}`);

  if (mountPoints.length > 0) {
    const randomStations = [...mountPoints]
      .sort(() => 0.5 - Math.random())
      .slice(0, 3);

    console.log("\nRandom sample stations (3):");
    randomStations.forEach((station, i) => {
      console.log(`  ${i + 1}. Name: ${station.name}`);
      console.log(`     Network: ${station.network}`);
      console.log(`     Country: ${station.country}`);
      console.log(
        `     Coordinates: ${station.latitude}°, ${station.longitude}°`
      );
      console.log(`     Navigation System: ${station.navSystem}`);
      console.log(`     Format: ${station.format}`);
      console.log(`     Encryption: ${station.encryption}`);
      console.log(`     Has fees: ${station.hasFeesApplied ? "Yes" : "No"}`);
      console.log(`     Bitrate: ${station.bitrate} bps`);
    });
  }

  console.log("\n" + "-".repeat(50));
}

async function fetchNetworkForDryRun(network) {
  const { data } = await fetchUrl(network.url, {
    "Ntrip-Version": "Ntrip/2.0",
    "User-Agent": "NtripCaster/1.0",
  });
  return parseNtripSourceTable(data, network.name).streams;
}

async function main() {
  try {
    // Parse command-line arguments
    const options = parseCommandLineArgs(process.argv);

    // Read networks configuration
    const configPath = path.join(__dirname, "..", "config.json");
    const configData = JSON.parse(await fs.readFile(configPath, "utf8"));

    if (options.dryRun) {
      console.log("Starting dry-run mode - testing network connections...\n");
    } else {
      // Create mounts directory if it doesn't exist
      options.mountsDir = path.join(__dirname, "../public/mounts");
      try {
        await fs.mkdir(options.mountsDir, { recursive: true });
        console.log(
          `Created or verified mounts directory at: ${options.mountsDir}`
        );
      } catch (err) {
        if (err.code !== "EEXIST") {
          console.error("Error creating mounts directory:", err);
        }
      }
    }

    // Check if we're processing a specific network or all
    const targetNetwork = process.argv
      .find((arg) => arg.startsWith("--network="))
      ?.split("=")[1];

    console.log("Loading mount points from networks...");

    // Track successfully processed networks
    const successfulNetworks = [];
    const dryRunResults = [];

    // Process each network or just the requested one
    for (const network of configData.networks) {
      if (targetNetwork && network.name !== targetNetwork) {
        continue; // Skip networks that don't match the requested one
      }

      console.log(`Processing network: ${network.name}`);

      try {
        // Add safe filename for this network
        network.safeFilename = generateSafeFilename(network.name);

        if (options.dryRun) {
          const streams = await fetchNetworkForDryRun(network);

          dryRunResults.push({
            network: network.name,
            totalMounts: streams.length,
          });

          showDryRunResults(network, streams);
        } else {
          // Process mount points and save to file with safe name
          await processMountPoints(network, options);
        }

        successfulNetworks.push(network);
        console.log(`Completed network: ${network.name}\n`);
      } catch (err) {
        console.error(`Failed to process network: ${network.name}`, err);
      }
    }

    if (options.dryRun) {
      console.log("\n=== DRY-RUN SUMMARY ===");
      dryRunResults.forEach((result) => {
        console.log(`${result.network}: ${result.totalMounts} mount points`);
      });
      console.log("\nDry-run completed!");
    } else {
      // Write successful networks to public/networks.json
      const publicDir = path.join(__dirname, "../public");
      const publicNetworksPath = path.join(publicDir, "networks.json");
      await fs.mkdir(publicDir, { recursive: true });
      await fs.writeFile(
        publicNetworksPath,
        JSON.stringify(successfulNetworks, null, 2),
        "utf8"
      );
      console.log(
        `Wrote successfully processed networks to: ${publicNetworksPath}`
      );

      console.log("All networks processed successfully!");
    }
  } catch (error) {
    console.error("Error processing networks:", error);
    process.exit(1);
  }
}

main();
