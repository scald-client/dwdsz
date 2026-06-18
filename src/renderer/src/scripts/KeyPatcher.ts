/**
 * Patches the Mojang public Xbox Live authentication key in Minecraft Bedrock executables.
 * Ported from KeyPatcher (GPLv3) — https://github.com/ambiennt/KeyPatcher
 */

import { InstalledVersionModel } from "./VersionManager";

const fs = window.require("fs") as typeof import("fs");
const path = window.require("path") as typeof import("path");

const OLD_ROOT_PUBLIC_KEY =
    "MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAE8ELkixyLcwlZryUQcu1TvPOmI2B7vX83ndnWRUaXm74wFfa5f/lwQNTfrLVHa2PmenpGI6JhIMUJaWZrjmMj90NoKNFSNBuKdm8rYiXsfaz3K36x/1U26HpG0ZxK/V1V";

const NEW_ROOT_PUBLIC_KEY =
    "MHYwEAYHKoZIzj0CAQYFK4EEACIDYgAECRXueJeTDqNRRgJi/vlRufByu/2G0i2Ebt6YMar5QX/R0DIIyrJMcUpruK4QveTfJSTp3Shlq4Gk34cD/4GUWwkv0DVuzeuB+tXija7HBxii03NHDbPAD0AKnLr2wdAp";

const VALID_EXECUTABLES = [
    "Minecraft.Windows.exe",
    "bedrock_server.exe",
    "bedrock_server_mod.exe",
    "bedrock_server",
    "libminecraftpe.so",
];

export class KeyPatchError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "KeyPatchError";
    }
}

function computeLpsArray(pattern: string): number[] {
    const lps = new Array<number>(pattern.length).fill(0);
    let length = 0;
    let i = 1;

    while (i < pattern.length) {
        if (pattern[i] === pattern[length]) {
            length++;
            lps[i] = length;
            i++;
        } else if (length !== 0) {
            length = lps[length - 1];
        } else {
            lps[i] = 0;
            i++;
        }
    }

    return lps;
}

function findPatternOffset(buffer: Buffer, pattern: string): number | null {
    const lps = computeLpsArray(pattern);
    let j = 0;

    for (let i = 0; i < buffer.length; i++) {
        const c = String.fromCharCode(buffer[i]);

        while (j > 0 && c !== pattern[j]) {
            j = lps[j - 1];
        }

        if (c === pattern[j]) {
            j++;
        }

        if (j === pattern.length) {
            return i - j + 1;
        }
    }

    return null;
}

function fileNameMatchesExecutable(fileName: string): boolean {
    const lower = fileName.toLowerCase();
    return VALID_EXECUTABLES.some(valid => valid.toLowerCase() === lower);
}

export function resolveMinecraftExecutable(searchPath: string): string | null {
    if (!fs.existsSync(searchPath)) {
        return null;
    }

    const stat = fs.statSync(searchPath);
    if (stat.isFile() && fileNameMatchesExecutable(path.basename(searchPath))) {
        return searchPath;
    }

    if (!stat.isDirectory()) {
        return null;
    }

    for (const entry of fs.readdirSync(searchPath)) {
        const entryPath = path.join(searchPath, entry);
        if (fs.statSync(entryPath).isFile() && fileNameMatchesExecutable(entry)) {
            return entryPath;
        }
    }

    return null;
}

export function patchMinecraftExecutable(exePath: string): { success: boolean; message: string; alreadyPatched?: boolean } {
    if (!fs.existsSync(exePath) || !fs.statSync(exePath).isFile()) {
        return { success: false, message: "Specified executable path doesn't exist on disk." };
    }

    if (!fileNameMatchesExecutable(path.basename(exePath))) {
        return { success: false, message: "File path did not resolve to a Minecraft executable." };
    }

    const fileBuffer = fs.readFileSync(exePath);
    const oldKeyOffset = findPatternOffset(fileBuffer, OLD_ROOT_PUBLIC_KEY);

    if (oldKeyOffset === null) {
        const newKeyOffset = findPatternOffset(fileBuffer, NEW_ROOT_PUBLIC_KEY);
        if (newKeyOffset !== null) {
            return {
                success: true,
                alreadyPatched: true,
                message: "Minecraft executable is already key-patched.",
            };
        }

        return {
            success: false,
            message:
                "Could not find the old Xbox authentication key. The executable may predate Xbox auth or use a newer key.",
        };
    }

    const newKeyBytes = Buffer.from(NEW_ROOT_PUBLIC_KEY, "ascii");
    newKeyBytes.copy(fileBuffer, oldKeyOffset);

    try {
        fs.writeFileSync(exePath, fileBuffer);
    } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        return {
            success: false,
            message:
                `Failed to write patched executable (${detail}). Close Minecraft and ensure the version folder is writable.`,
        };
    }

    return { success: true, message: "Successfully patched Mojang public Xbox authentication key." };
}

export async function keyPatchInstalledVersion(
    version: InstalledVersionModel,
    platform?: { isProcessRunning(name: string): Promise<unknown> }
): Promise<void> {
    const exePath = resolveMinecraftExecutable(path.join(version.path, "Minecraft.Windows.exe"))
        ?? resolveMinecraftExecutable(version.path);

    if (!exePath) {
        throw new KeyPatchError("Could not locate Minecraft.Windows.exe in the installed version folder.");
    }

    if (platform) {
        const running = await platform.isProcessRunning("Minecraft.Windows.exe");
        if (running) {
            throw new KeyPatchError("Close Minecraft before applying the key patch.");
        }
    }

    const result = patchMinecraftExecutable(exePath);
    if (!result.success) {
        throw new KeyPatchError(result.message);
    }

    console.log(`[KeyPatcher] ${result.message}`, exePath);
}
