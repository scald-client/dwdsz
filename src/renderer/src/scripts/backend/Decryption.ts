import { useAppStore } from "@renderer/states/AppStore";

/** Built-in CIK UUID → hex-encoded CIK data. */
export const BUILTIN_CIK_KEYS: Record<string, string> = {
    "bdb9e791-c97c-3734-e1a8-bc602552df06": "91E7B9BD7CC93437E1A8BC602552DF06C9A969FBFCBBF5F46D71250AF226CF6AC7D15C25F9546344549391D16857391F",
    "1f49d63f-8bf5-1f8d-ed7e-dbd89477dad9": "3FD6491FF58B8D1FED7EDBD89477DAD9802814007571F6A353C710BA972EF113C6F250C54B315AF61A33CCA5DE85B08A",
    "33ec8436-5a0e-4f0d-b1ce-3f29c3955039": "3684EC330E5A0D4FB1CE3F29C3955039217587B8E319459CBA2EF26F8DE68EA89AB6DC0FBC1142D09F4498B0BEE22496",
};

/** @deprecated Use {@link loadAllCikKeys} instead. */
export const CIK_KEYS = BUILTIN_CIK_KEYS;

export interface CikFileEntry {
    uuid: string;
    filePath: string;
}

const fs = window.require("fs") as typeof import("fs");
const path = window.require("path") as typeof import("path");

function getLauncherPath(): string {
    return useAppStore.getState().platform.getPaths().launcherPath;
}

/** User-editable JSON at `%APPDATA%\\CQR\\Launcher\\cik_keys.json`. */
export function getUserCikKeysPath(): string {
    return path.join(getLauncherPath(), "cik_keys.json");
}

/** Folder for `.cik` files (e.g. from CikExtractor) at `%APPDATA%\\CQR\\Launcher\\Cik\\`. */
export function getCikFolderPath(): string {
    return path.join(getLauncherPath(), "Cik");
}

function parseCikFile(filePath: string): { uuid: string; hex: string } | null {
    try {
        const data = fs.readFileSync(filePath);
        if (data.length < 48) return null;

        const guidBytes = data.subarray(0, 16);
        const hexParts: string[] = [];
        for (let i = 0; i < 16; i += 4) {
            hexParts.push(
                guidBytes[i + 3].toString(16).padStart(2, "0") +
                guidBytes[i + 2].toString(16).padStart(2, "0") +
                guidBytes[i + 1].toString(16).padStart(2, "0") +
                guidBytes[i].toString(16).padStart(2, "0")
            );
        }
        const uuid = `${hexParts[0]}-${hexParts[1]}-${hexParts[2]}-${hexParts[3]}-${hexParts[4]}`;
        const hex = data.subarray(16, 48).toString("hex").toUpperCase();
        return { uuid: uuid.toLowerCase(), hex };
    } catch {
        return null;
    }
}

function loadUserCikKeysJson(): Record<string, string> {
    const keysPath = getUserCikKeysPath();
    if (!fs.existsSync(keysPath)) return {};

    try {
        const parsed = JSON.parse(fs.readFileSync(keysPath, "utf-8")) as Record<string, string>;
        const normalized: Record<string, string> = {};
        for (const [uuid, hex] of Object.entries(parsed)) {
            if (typeof hex === "string" && hex.length > 0) {
                normalized[uuid.toLowerCase()] = hex.toUpperCase();
            }
        }
        return normalized;
    } catch (e) {
        console.warn("[Decryption] Failed to parse cik_keys.json:", e);
        return {};
    }
}

/** Loads built-in keys, user JSON keys, and keys parsed from `.cik` files. */
export function loadAllCikKeys(): Record<string, string> {
    const merged: Record<string, string> = {};

    for (const [uuid, hex] of Object.entries(BUILTIN_CIK_KEYS)) {
        merged[uuid.toLowerCase()] = hex.toUpperCase();
    }

    for (const [uuid, hex] of Object.entries(loadUserCikKeysJson())) {
        merged[uuid.toLowerCase()] = hex;
    }

    const cikFolder = getCikFolderPath();
    if (fs.existsSync(cikFolder)) {
        for (const entry of fs.readdirSync(cikFolder)) {
            if (!entry.toLowerCase().endsWith(".cik")) continue;
            const parsed = parseCikFile(path.join(cikFolder, entry));
            if (parsed) merged[parsed.uuid] = parsed.hex;
        }
    }

    return merged;
}

/** Returns `.cik` file paths for use with XVDTool `-cikfile`. */
export function loadCikFiles(): CikFileEntry[] {
    const cikFolder = getCikFolderPath();
    if (!fs.existsSync(cikFolder)) return [];

    const entries: CikFileEntry[] = [];
    for (const file of fs.readdirSync(cikFolder)) {
        if (!file.toLowerCase().endsWith(".cik")) continue;
        const filePath = path.join(cikFolder, file);
        const uuidFromName = file.replace(/\.cik$/i, "").toLowerCase();
        const parsed = parseCikFile(filePath);
        entries.push({
            uuid: parsed?.uuid ?? uuidFromName,
            filePath,
        });
    }
    return entries;
}
