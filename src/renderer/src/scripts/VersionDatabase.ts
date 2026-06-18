import { useAppStore } from "@renderer/states/AppStore";
import { SemVersion } from "@renderer/scripts/classes/SemVersion";
import { IJSONModel } from "@renderer/scripts/contracts/IJSONModel";

const fs = window.require("fs") as typeof import("fs");
const { createHash } = window.require("crypto") as typeof import("crypto");
const path = window.require("path") as typeof import("path");

function getPaths() {
    return useAppStore.getState().platform.getPaths();
}

export type MinecraftVersionType = "preview" | "release";
export class MinecraftVersionData implements IJSONModel {
    static readonly VERSION_REGEX = /(\d+)\.(\d+)\.(\d+)$/;
    static readonly CAL_VER_START_NUMBER = 26;

    version: SemVersion;
    uuid: string;
    type: MinecraftVersionType;
    urls: string[];

    constructor(version: SemVersion, uuid: string, type: MinecraftVersionType, urls: string[]) {
        this.version = version;
        this.uuid = uuid;
        this.type = type;
        this.urls = urls;
    }

    toString() {
        return MinecraftVersionData.toString(this);
    }

    getName() {
        const versionString = this.getDisplayVersion();
        return this.type === "preview" ? `Preview ${versionString}` : `Release ${versionString}`;
    }

    /** User-facing Bedrock version label (e.g. calver 26.30.05 → 1.26.30.5). */
    getDisplayVersion(): string {
        return MinecraftVersionData.formatBedrockDisplayVersion(this.version);
    }

    static formatBedrockDisplayVersion(sem: SemVersion): string {
        const raw = sem.originalString ?? sem.toString();
        const parts = raw.split(".");

        if (
            sem.major >= MinecraftVersionData.CAL_VER_START_NUMBER &&
            sem.build === 0 &&
            parts.length === 3
        ) {
            return `1.${sem.major}.${sem.minor}.${sem.patch}`;
        }

        if (sem.build > 0) {
            return `${sem.major}.${sem.minor}.${sem.patch}.${sem.build}`;
        }

        return `${sem.major}.${sem.minor}.${sem.patch}`;
    }

    static versionIdentity(version: MinecraftVersionData): string {
        return `${version.type}:${MinecraftVersionData.formatBedrockDisplayVersion(version.version)}`;
    }

    static toString(version: MinecraftVersionData): string {
        return `${version.version.toString()}-${version.type}`
    }

    static fromObject(obj: any): MinecraftVersionData {
        if (!("version" in obj) || !("uuid" in obj) || !("type" in obj) || !("urls" in obj)) {
            throw new Error("Invalid version data object");
        }

        return new MinecraftVersionData(
            SemVersion.fromString(obj.version),
            obj.uuid,
            obj.type,
            obj.urls
        );
    }

    static toObject(version: MinecraftVersionData): any {
        return {
            version: version.version.toString(),
            uuid: version.uuid,
            type: version.type,
            urls: version.urls,
        };
    }

    toObject(): any {
        return MinecraftVersionData.toObject(this);
    }

    static fromJSON(json: string): MinecraftVersionData {
        const obj = JSON.parse(json);
        return MinecraftVersionData.fromObject(obj);
    }

    toJSON(): string {
        return JSON.stringify(this.toObject());
    }

    // Version prettify copied from https://github.com/LukasPAH/minecraft-windows-gdk-version-db/blob/main/getLatestVersion.ts
    static prettifyVersionNumbers(version: string): string | null {
        version = version.toLowerCase().replace("microsoft.minecraftuwp_", "").replace("microsoft.minecraftwindowsbeta_", "").replace(".0_x64__8wekyb3d8bbwe", "");

        const versionMatch = version.match(this.VERSION_REGEX);

        if (versionMatch === null) {
            return null;
        }

        const majorVersion = versionMatch[1];
        if (majorVersion === undefined) {
            return null;
        }

        const minorVersion = versionMatch[2];
        if (minorVersion === undefined) {
            return null;
        }

        const patchVersionUnprocessed = versionMatch[3];
        if (patchVersionUnprocessed === undefined) {
            return null;
        }

        const patchVersion = (parseInt(patchVersionUnprocessed) / 100).toFixed(2);

        let versionString = `${majorVersion}.${minorVersion}.${patchVersion}`;
        if (parseInt(minorVersion) >= this.CAL_VER_START_NUMBER) {
            versionString = `${minorVersion}.${patchVersion}`;
        }

        return versionString;
    }

    static buildVersionPath(versionHasError: boolean, format: string, type: string, uuid: string): string {
        return path.join(getPaths().versionsPath, `Minecraft-${!versionHasError ? format + "-" : "x.x.x.x-"}${type.toLowerCase()}-${uuid}.msixvc`);
    }
}

export class VersionCacheModel implements IJSONModel {
    /** Bump when cache format or merge logic changes to force a refresh. */
    public static CACHE_SCHEMA_VERSION = 3;
    public static REFRESH_INTERVAL_MINUTES = 30;
    versions: MinecraftVersionData[];
    lastUpdated: Date;
    fileVersion: number;
    cacheSchemaVersion: number;

    constructor(versions: MinecraftVersionData[], lastUpdated: Date, fileVersion: number, cacheSchemaVersion = VersionCacheModel.CACHE_SCHEMA_VERSION) {
        this.versions = versions;
        this.lastUpdated = lastUpdated;
        this.fileVersion = fileVersion;
        this.cacheSchemaVersion = cacheSchemaVersion;
    }

    isOutdated(): boolean {
        if (this.cacheSchemaVersion < VersionCacheModel.CACHE_SCHEMA_VERSION) {
            return true;
        }
        const currentTime = new Date();
        const discardOldDataTime = new Date(currentTime.getTime() - VersionCacheModel.REFRESH_INTERVAL_MINUTES * 60 * 1000);
        return this.lastUpdated < discardOldDataTime;
    }

    toString(): string {
        return `VersionCacheModel with ${this.versions.length} versions, last updated at ${this.lastUpdated.toISOString()} and hash ${this.hash()}`;
    }

    hash(): string {
        // We create a hash of the version cache data to be able to quickly compare if the cache is different from the remote database
        const hash = createHash("sha256");
        hash.update(JSON.stringify(this.lastUpdated));
        for (const version of this.versions) {
            hash.update(version.uuid.toString());
        }
        return hash.digest("hex");
    }

    static fromObject(obj: any): VersionCacheModel {
        if (!("versions" in obj) || !("last_updated" in obj)) {
            throw new Error("Invalid version cache object");
        }

        return new VersionCacheModel(
            obj.versions.map((v: any) =>
                MinecraftVersionData.fromObject(v)
            ),
            new Date(obj.last_updated),
            obj.file_version || 0,
            obj.cache_schema_version ?? 0
        );
    }

    static toObject(cache: VersionCacheModel): any {
        return {
            versions: cache.versions.map(v => v.toObject()),
            last_updated: cache.lastUpdated.toISOString(),
            file_version: cache.fileVersion,
            cache_schema_version: cache.cacheSchemaVersion,
        };
    }

    toObject(): any {
        return VersionCacheModel.toObject(this);
    }

    static fromJSON(json: string): VersionCacheModel {
        const obj = JSON.parse(json);
        return VersionCacheModel.fromObject(obj);
    }

    toJSON(): string {
        return JSON.stringify(this.toObject(), undefined, 4);
    }
}

// Contract for the version database file, this is the format of the JSON file that we fetch from the remote database
interface HistoricalVersionsContract {
    file_version: number;
    previewVersions: {
        version: string;
        urls: string[];
    }[];
    releaseVersions: {
        version: string;
        urls: string[];
    }[];
}

interface SupplementalVersionsIndex {
    version: {
        versions: {
            gdk?: {
                preview: string[];
                release: string[];
            };
            uwp?: {
                preview: string[];
                release: string[];
            };
        };
    };
}

interface SupplementalGdkBinary {
    version: string;
    urls?: string[];
    file_name?: string;
    content_id?: string;
    version_id?: string;
}

interface SupplementalArchEntry {
    urls?: string[];
    version?: string;
    appx?: { version?: string; file_name?: string };
    eappx?: { version?: string; file_name?: string };
}

interface SupplementalGdkResponse {
    binaries?: {
        arch?: {
            x64?: SupplementalArchEntry | SupplementalGdkBinary;
        };
    };
}

export class VersionDatabase {
    private static readonly DATABASE_URL: string = "https://raw.githubusercontent.com/LukasPAH/minecraft-windows-gdk-version-db/refs/heads/main/historical_versions.json";
    private static readonly SUPPLEMENTAL_INDEX_URL: string = "https://raw.githubusercontent.com/reversedcodes/minecraft-bedrock-meta-database/main/bedrock/client/versions.json";
    private static readonly SUPPLEMENTAL_GDK_URL = (type: MinecraftVersionType, version: string) =>
        `https://raw.githubusercontent.com/reversedcodes/minecraft-bedrock-meta-database/main/bedrock/client/${type}/gdk/${version}.json`;
    private static readonly SUPPLEMENTAL_UWP_URL = (type: MinecraftVersionType, version: string) =>
        `https://raw.githubusercontent.com/reversedcodes/minecraft-bedrock-meta-database/main/bedrock/client/${type}/uwp/${version}.json`;
    private Versions: VersionCacheModel;

    constructor() {
        this.Versions = new VersionCacheModel([], new Date(0), -1);
    }

    async update(forceRefresh = false): Promise<MinecraftVersionData[] | Error> {
        // First we will check if we have a valid cache of the version database, 
        const cachePath = getPaths().cachedVersionsFilePath;
        let cacheData: VersionCacheModel | null = null;
        if (fs.existsSync(cachePath)) {
            try {
                cacheData = VersionCacheModel.fromJSON(fs.readFileSync(cachePath, "utf-8"));
            }
            catch (e) {
                console.error("Failed to parse version cache file, ignoring cache. ", e);
            }
        }

        // Helper function to fetch the remote database and convert it to our internal model, 
        // we will use this in multiple places in the code below, so it's better to have it as a separate function
        const fetchRemoteDatabase = async (): Promise<VersionCacheModel> => {
            // Try to fetch the remote database, if this fails we will throw an error, if it succeeds we will convert the data to our internal model and return it
            try {
                const response = await fetch(`${VersionDatabase.DATABASE_URL}?t=${Date.now()}`);
                if (!response.ok) {
                    throw new Error(`Failed to fetch version database from ${VersionDatabase.DATABASE_URL}: ${response.status} ${response.statusText}`);
                }

                // Convert the data from the remote database to our internal model, 
                const data: HistoricalVersionsContract = await response.json() as HistoricalVersionsContract;
                const baseModel = VersionDatabase.convertHistoricalContract(data);
                const mergedVersions = await VersionDatabase.mergeSupplementalVersions(baseModel.versions);
                return new VersionCacheModel(mergedVersions, new Date(), data.file_version, VersionCacheModel.CACHE_SCHEMA_VERSION);
            }
            catch (e) {
                throw new Error("Failed to fetch version database. " + e);
            }
        }

        const applySupplementalMerge = async (base: VersionCacheModel): Promise<VersionCacheModel> => {
            const mergedVersions = await VersionDatabase.mergeSupplementalVersions(base.versions);
            if (mergedVersions.length === base.versions.length) {
                return base;
            }
            console.log(`Supplemental version database added ${mergedVersions.length - base.versions.length} new versions.`);
            return new VersionCacheModel(mergedVersions, new Date(), base.fileVersion, VersionCacheModel.CACHE_SCHEMA_VERSION);
        };


        // Now we will check if the cache is valid, 
        // if it is we will use it, if it's not we will try to fetch the remote database, 
        // if that fails we will use the cache if it's available, 
        // if that also fails we will throw an error
        // (That's lot's of ifs lol)
        console.log(`Checking version database cache validity. forceRefresh=${forceRefresh}, Cache exists: ${!!cacheData}, Cache is outdated: ${cacheData?.isOutdated() ?? "N/A"}`);
        if (forceRefresh || cacheData?.isOutdated()) {
            console.log(forceRefresh ? "Force refreshing version database..." : "Cache is outdated, fetching remote database...");
            try {
                this.Versions = await fetchRemoteDatabase();
                fs.writeFileSync(cachePath, this.Versions.toJSON(), "utf-8");
                console.log(`Updated version database cache with ${this.Versions.versions.length} versions (file_version: ${this.Versions.fileVersion}).`);
                return this.Versions.versions;
            }
            catch (e) {
                console.error("Failed to fetch version database, using cache if available. ", e);
                if (cacheData) {
                    console.log("Using cached version database due to fetch failure.");
                    this.Versions = await applySupplementalMerge(cacheData);
                    fs.writeFileSync(cachePath, this.Versions.toJSON(), "utf-8");
                    return this.Versions.versions;
                }
                return new Error(`Failed to fetch version database and no valid cache available. ${e}`);
            }
        }

        if (cacheData) {
            console.log("Using cached version database.");
            this.Versions = await applySupplementalMerge(cacheData);
            fs.writeFileSync(cachePath, this.Versions.toJSON(), "utf-8");
            return this.Versions.versions;
        }

        console.warn("No version database cache available, and cache is not outdated but empty. This likely means the cache file was corrupted or invalid. Attempting to fetch remote database...");
        try {
            // If we reached this point, it means the cache is either not present or invalid, 
            // but it's also not outdated, which likely means the cache file was corrupted or invalid in some way, 
            // so we will attempt to fetch the remote database, if that fails we will throw an error since we have no valid cache to fall back to
            this.Versions = await fetchRemoteDatabase();
            fs.writeFileSync(cachePath, this.Versions.toJSON(), "utf-8");
            return this.Versions.versions;
        }
        catch (e) {
            console.error("Failed to fetch version database, and no valid cache available. ", e);
            return new Error(`Failed to fetch version database and no valid cache available. ${e}`);
        }
    }

    getVersionByUUID(uuid: string): MinecraftVersionData | null {
        return this.Versions.versions.find(version => version.uuid === uuid) ?? null;
    }

    getVersionBySemVersion(semVersion: SemVersion): MinecraftVersionData | null {
        const direct = this.Versions.versions.find(version => version.version.matches(semVersion));
        if (direct) return direct;

        const targetDisplay = MinecraftVersionData.formatBedrockDisplayVersion(semVersion);
        return this.Versions.versions.find(version =>
            MinecraftVersionData.formatBedrockDisplayVersion(version.version) === targetDisplay
        ) ?? null;
    }

    getAllVersions(): MinecraftVersionData[] {
        return this.Versions.versions;
    }

    private static fixVersionString(version: string): string {
        return version.replace("Release ", "").replace("Preview ", "");
    }

    private static extractUuidFromUrls(urls: string[]): string {
        if (!urls.length) return "";
        for (const url of urls) {
            const matches = url.match(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g);
            if (matches?.length) {
                return matches[matches.length - 1];
            }
        }
        return "";
    }

    private static ensureVersionUuid(version: MinecraftVersionData): MinecraftVersionData {
        if (version.uuid) return version;
        const fallbackUuid = MinecraftVersionData.versionIdentity(version).replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase();
        return new MinecraftVersionData(version.version, fallbackUuid, version.type, version.urls);
    }

    private static convertHistoricalContract(data: HistoricalVersionsContract): VersionCacheModel {
        const allVersions = [
            ...data.releaseVersions.map(v => VersionDatabase.ensureVersionUuid(new MinecraftVersionData(
                SemVersion.fromString(VersionDatabase.fixVersionString(v.version)),
                VersionDatabase.extractUuidFromUrls(v.urls),
                "release",
                v.urls
            ))),
            ...data.previewVersions.map(v => VersionDatabase.ensureVersionUuid(new MinecraftVersionData(
                SemVersion.fromString(VersionDatabase.fixVersionString(v.version)),
                VersionDatabase.extractUuidFromUrls(v.urls),
                "preview",
                v.urls
            ))),
        ];

        return new VersionCacheModel(allVersions, new Date(), data.file_version, VersionCacheModel.CACHE_SCHEMA_VERSION);
    }

    private static normalizeVersionKey(type: MinecraftVersionType, version: string): string {
        try {
            const sem = SemVersion.fromString(version);
            return `${type}:${MinecraftVersionData.formatBedrockDisplayVersion(sem)}`;
        } catch {
            return `${type}:${version}`;
        }
    }

    private static async mergeSupplementalVersions(baseVersions: MinecraftVersionData[]): Promise<MinecraftVersionData[]> {
        const merged = [...baseVersions];
        const known = new Set(baseVersions.map(v => MinecraftVersionData.versionIdentity(v)));

        let index: SupplementalVersionsIndex;
        try {
            const response = await fetch(`${VersionDatabase.SUPPLEMENTAL_INDEX_URL}?t=${Date.now()}`);
            if (!response.ok) {
                console.warn(`Supplemental version index unavailable (${response.status}).`);
                return merged;
            }
            index = await response.json() as SupplementalVersionsIndex;
        } catch (e) {
            console.warn("Failed to fetch supplemental version index:", e);
            return merged;
        }

        const versionChannels = index.version?.versions;
        if (!versionChannels) return merged;

        type ChannelKind = "gdk" | "uwp";
        const supplementalEntries: { type: MinecraftVersionType; channel: ChannelKind; version: string }[] = [];

        for (const channel of ["gdk", "uwp"] as const) {
            const bucket = versionChannels[channel];
            if (!bucket) continue;
            // UWP legacy entries rarely ship msixvc URLs — GDK first for installable builds.
            supplementalEntries.push(
                ...bucket.release.map(version => ({ type: "release" as const, channel, version })),
                ...bucket.preview.map(version => ({ type: "preview" as const, channel, version })),
            );
        }

        // Prefer GDK fetches before UWP so msixvc-capable versions are resolved first.
        supplementalEntries.sort((a, b) => {
            if (a.channel === b.channel) return 0;
            return a.channel === "gdk" ? -1 : 1;
        });

        const missing = supplementalEntries.filter(entry =>
            !known.has(VersionDatabase.normalizeVersionKey(entry.type, entry.version))
        );
        if (missing.length === 0) return merged;

        console.log(`Fetching ${missing.length} supplemental versions (GDK + UWP)...`);

        const concurrency = 8;
        for (let i = 0; i < missing.length; i += concurrency) {
            const chunk = missing.slice(i, i + concurrency);
            const fetched = await Promise.all(chunk.map(entry =>
                VersionDatabase.fetchSupplementalVersion(entry.type, entry.channel, entry.version)
            ));
            for (const version of fetched) {
                if (!version) continue;
                const identity = MinecraftVersionData.versionIdentity(version);
                if (known.has(identity)) continue;
                known.add(identity);
                merged.push(version);
            }
        }

        return merged;
    }

    private static async fetchSupplementalVersion(
        type: MinecraftVersionType,
        channel: "gdk" | "uwp",
        version: string
    ): Promise<MinecraftVersionData | null> {
        const url = channel === "gdk"
            ? VersionDatabase.SUPPLEMENTAL_GDK_URL(type, version)
            : VersionDatabase.SUPPLEMENTAL_UWP_URL(type, version);
        try {
            const response = await fetch(url);
            if (!response.ok) return null;

            const data = await response.json() as SupplementalGdkResponse;
            const binary = data.binaries?.arch?.x64;
            if (!binary) return null;

            const urls = "urls" in binary ? binary.urls : undefined;
            const versionStr = "version" in binary ? binary.version : binary.appx?.version;
            if (!urls?.length || !versionStr) return null;

            return VersionDatabase.ensureVersionUuid(new MinecraftVersionData(
                SemVersion.fromString(versionStr),
                VersionDatabase.extractUuidFromUrls(urls),
                type,
                urls
            ));
        } catch {
            return null;
        }
    }
}