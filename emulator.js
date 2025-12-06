const fs = require('fs');
const { SerialPort } = require('serialport');
const vm = require('vm');

// --- Argument Parsing ---
const portPath = process.argv[2];
if (!portPath) {
    console.error('Usage: node emulator.js <SerialPortPath>');
    console.log('Available ports:');
    SerialPort.list().then(ports => {
        ports.forEach(port => console.log(` - ${port.path}`));
        process.exit(1);
    });
    return;
}

// --- Serial Setup ---
const port = new SerialPort({
    path: portPath,
    baudRate: 115200,
}, function (err) {
    if (err) {
        return console.log('Error opening port: ', err.message);
    }
});

console.log(`Connected to ${portPath} at 115200 baud.`);

// --- Simulation State ---
let simState = {
    gear: 1,
    rpm: 3000,
    speed: 0,
    brakeBias: 54.5,
    fuelTarget: 1.25,
    lastLapTime: 85.432, // seconds
    delta: 0.0,
    ersLevel: 50.0, // percent
    flag: 0, // 0: None, 1: Yellow, 2: Red
    ersMode: 3,
    battery: 95.0,
    drs: 0,
    tyreTemps: [85, 85, 80, 80], // FL, FR, RL, RR
    brakeTemps: [300, 300, 250, 250],

    // Internal simulation helpers
    maxRpm: 12000,
    time: 0
};

// --- Mock SimHub API ---
const sandbox = {
    $prop: function (propName) {
        switch (propName) {
            case 'GameRawData.Physics.Gear': return simState.gear;
            case 'Rpms': return simState.rpm;
            case 'SpeedKmh': return simState.speed;
            case 'GameRawData.Graphics.BrakeBias': return simState.brakeBias;
            case 'LastLapTime': return simState.lastLapTime;
            case 'PersistantTrackerPlugin.SessionBestLiveDeltaSeconds': return simState.delta;
            case 'GameRawData.Graphics.Energy': return simState.ersLevel;
            case 'GameRawData.Graphics.Flag':
                if (simState.flag === 1) return 1;
                if (simState.flag === 2) return 2;
                return 0; // Green or none
            case 'BatteryCharge': return simState.battery;
            case 'GameRawData.Graphics.DRS': return simState.drs;
            case 'TyreTemperatureFrontLeft': return simState.tyreTemps[0];
            case 'TyreTemperatureFrontRight': return simState.tyreTemps[1];
            case 'TyreTemperatureRearLeft': return simState.tyreTemps[2];
            case 'TyreTemperatureRearRight': return simState.tyreTemps[3];
            case 'BrakeTemperatureFrontLeft': return simState.brakeTemps[0];
            case 'BrakeTemperatureFrontRight': return simState.brakeTemps[1];
            case 'BrakeTemperatureRearLeft': return simState.brakeTemps[2];
            case 'BrakeTemperatureRearRight': return simState.brakeTemps[3];
            default:
                // console.log(`Warning: Measured unknown prop ${propName}`);
                return 0;
        }
    },
    serial: {
        write: function (data) {
            // Data comes in as a JS array from the script: [0xFA, 0xFB, ...]
            // Check if it's already a Buffer or array
            let buffer;
            if (Array.isArray(data)) {
                buffer = Buffer.from(data);
            } else {
                // Assuming it might be a typed array or buffer already?
                // The provided script uses a plain array 'var packet = [...]'
                buffer = Buffer.from(data);
            }
            port.write(buffer);
            // logging less frequently to avoid spam
            // if (Math.random() < 0.05) console.log(`Sent ${buffer.length} bytes`);
        }
    },
    // Add standard JS globals that might be used
    console: console,
    Math: Math,
    DataView: DataView,
    ArrayBuffer: ArrayBuffer,
    isNaN: isNaN
};

vm.createContext(sandbox);

// --- Load User Script ---
const scriptCode = fs.readFileSync('simhub_script.js', 'utf8');

// The user script is designed to run in a loop (Update loop).
// We'll wrap it in a function if possible, or just re-run the script code?
// SimHub's "Javascript Message" runs the code repeatedly.
// So we should pre-compile it and run it on tick.
const script = new vm.Script(scriptCode);

// --- Game Logic Simulation ---
function updateSimulation() {
    simState.time += 0.05; // 50ms tick

    // Simulate RPM
    simState.rpm += 200;
    if (simState.rpm > simState.maxRpm) {
        simState.rpm = 4000;
        simState.gear++;
        if (simState.gear > 8) simState.gear = 1;
    }

    // Simulate Speed (rough approx)
    simState.speed = (simState.rpm / 12000) * (simState.gear * 40);

    // Simulate Flag (randomly 5% chance of flag)
    if (Math.random() < 0.005) {
        simState.flag = (simState.flag + 1) % 3; // Cycle 0, 1, 2
        console.log(`Flag changed to ${simState.flag}`);
    }

    // Simulate Delta (Oscillate)
    simState.delta = Math.sin(simState.time) * 1.5;

    // Simulate Temps (drift)
    simState.tyreTemps[0] = 80 + Math.sin(simState.time * 0.1) * 10;
}

// --- Main Loop ---
setInterval(() => {
    updateSimulation();
    try {
        script.runInContext(sandbox);
    } catch (e) {
        console.error("Error running script:", e);
    }
}, 50); // Run at 20Hz (50ms)

console.log("Emulator running... Press Ctrl+C to stop.");
