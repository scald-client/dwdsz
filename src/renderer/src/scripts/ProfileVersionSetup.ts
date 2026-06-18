import { VersionImportData } from "@renderer/popups/VersionPickerPopup";
import { useAppStore } from "@renderer/states/AppStore";
import { ProgressBar } from "@renderer/states/ProgressBarStore";
import { SemVersion } from "./classes/SemVersion";
import { keyPatchInstalledVersion } from "./KeyPatcher";
import { MinecraftVersionType } from "./VersionDatabase";

export interface ProfileVersionSetupOptions {
    minecraftVersion: string;
    versionUuid: string | null;
    importData?: VersionImportData;
    keyPatch: boolean;
}

/**
 * Installs the selected Minecraft version (if needed) and optionally applies the Xbox key patch.
 * Returns the resolved version UUID for the profile.
 */
export async function setupProfileVersion(options: ProfileVersionSetupOptions): Promise<string> {
    const { versionManager, platform } = useAppStore.getState();
    let versionUuid = options.versionUuid;

    if (options.importData) {
        const data = options.importData;
        await ProgressBar.useAsync(async ({ setStatus, setMessage, setProgress }) => {
            setStatus("importing");
            setMessage(`Installing ${data.name}...`);
            setProgress(0);

            await versionManager.installVersion({
                kind: "imported",
                name: data.name,
                version: SemVersion.fromString(data.version),
                type: data.type.toLowerCase() as MinecraftVersionType,
                uuid: data.uuid,
                file: data.file,
            });
        }, true);

        versionUuid = data.uuid;
    }

    if (!versionUuid) {
        await versionManager.database.update();
        const semVersion = SemVersion.fromString(options.minecraftVersion);
        const dbVersion = versionManager.database.getVersionBySemVersion(semVersion);
        if (!dbVersion) {
            throw new Error(`Minecraft version ${options.minecraftVersion} was not found in the version database.`);
        }
        versionUuid = dbVersion.uuid;
    }

    let installed = versionManager.getInstalledVersionByUUID(versionUuid);
    if (!installed) {
        await versionManager.downloadExtractAndInstallVersion(versionUuid);
        installed = versionManager.getInstalledVersionByUUID(versionUuid);
    }

    if (!installed) {
        throw new Error("Failed to install the selected Minecraft version.");
    }

    if (options.keyPatch) {
        await ProgressBar.useAsync(async ({ setStatus, setMessage, setProgress }) => {
            setStatus("other");
            setMessage("Applying KeyPatch (Xbox authentication key)...");
            setProgress(0.5);
            await keyPatchInstalledVersion(installed!, platform);
        }, true);
    }

    return versionUuid;
}
