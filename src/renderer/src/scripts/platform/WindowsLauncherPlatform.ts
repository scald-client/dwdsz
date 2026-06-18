import { ILauncherPlatform, LauncherPaths, ProcessInfo, ShortcutOptions } from "@renderer/scripts/platform/LauncherPlatform";
import { EnsureVersionFiles, IsRegistered, LaunchMinecraft, LaunchMinecraftDirect, RegisterVersion, SyncProxyDllForProfile, UnregisterCurrent } from "../AppRegistry";
import { getMinecraftProcessIds } from "../DllInjector";
import { PathUtils } from "../PathUtils";
import { Profile } from "../Profiles";
import { InstalledVersionModel } from "../VersionManager";
import { ensureProfileJunction, inspectRoamingState, resolveProfileDataPath, resolveRoamingPath } from "../ProfileDataLinker";

const os = window.require("os") as typeof import("os");
const child = window.require("child_process") as typeof import("child_process");
const path = window.require("path") as typeof import("path");

type RegeditModule = typeof import("regedit-rs");

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export class WindowsLauncherPlatform implements ILauncherPlatform {
    private static CachedRegedit: RegeditModule | null;
    private static CachedWindowsShortcuts: typeof import("windows-shortcuts") | null;
    private static StartMenuFolder = `${os.homedir()}\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs`;
    private static CachedLauncherPaths: LauncherPaths | null = null;

    constructor() {
        WindowsLauncherPlatform.getRegeditModule();
        WindowsLauncherPlatform.getWindowsShortcutsModule();
    }

    async runCommand(command: string, stdout?: (data: string) => void): Promise<number> {
        return new Promise<number>((resolve, reject) => {
            const [cmd, ...args] = command.split(" ");
            const exec_proc = child.spawn(cmd, args, { shell: true });

            if (stdout) {
                exec_proc.stdout?.on("data", (data) => stdout(data.toString()));
            }

            exec_proc.stderr?.on("data", (data) => {
                console.error(`[Command Error] ${data}`);
            });

            exec_proc.on("close", (exit_code) => {
                if (exit_code !== 0) {
                    reject(new Error(`Command failed with exit code ${exit_code}.`));
                    return;
                }
                resolve(exit_code ?? 0);
            });
        });
    }

    getPlatformFullName(): string {
        return `Windows ${os.release()} (${os.arch()})`;
    }

    isProcessRunning(executableName: string): Promise<ProcessInfo | null> {
        return new Promise((resolve) => {
            const proc = child.spawn(
                "tasklist",
                ["/FI", `IMAGENAME eq ${executableName}`, "/FO", "CSV", "/NH"],
                { encoding: "utf-8" } as any
            );

            let stdout = "";
            proc.stdout?.on("data", (data: string | Buffer) => { stdout += data.toString(); });
            proc.on("error", () => resolve(null));
            proc.on("close", () => {
                try {
                    const lines = stdout.trim().split("\n").filter(l => l && !l.includes("No tasks"));
                    if (lines.length === 0) {
                        resolve(null);
                        return;
                    }

                    // Return the first live process; multi-instance uses getMinecraftProcessIds() for all PIDs.
                    const checkLine = async (index: number) => {
                        if (index >= lines.length) {
                            resolve(null);
                            return;
                        }
                        const match = lines[index]?.match(/^"[^"]+","(\d+)"/);
                        const pid = match ? parseInt(match[1], 10) : -1;
                        if (pid <= 0) {
                            await checkLine(index + 1);
                            return;
                        }
                        const alive = await this.isLiveProcess(pid);
                        if (alive) {
                            resolve({ pid, cwd: "", executableName });
                            return;
                        }
                        await checkLine(index + 1);
                    };

                    void checkLine(0);
                } catch {
                    resolve(null);
                }
            });
        });
    }

    private isLiveProcess(pid: number): Promise<boolean> {
        return new Promise((resolve) => {
            const proc = child.spawn(
                "powershell",
                [
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -Property ThreadCount).ThreadCount`,
                ],
                { encoding: "utf-8" } as any
            );

            let stdout = "";
            proc.stdout?.on("data", (data: string | Buffer) => { stdout += data.toString(); });
            proc.on("error", () => resolve(true));
            proc.on("close", () => {
                const threadCount = parseInt(stdout.trim(), 10);
                if (Number.isNaN(threadCount)) {
                    resolve(true);
                    return;
                }
                resolve(threadCount > 0);
            });
        });
    }

    createShortcut(options: ShortcutOptions): Promise<void> {
        const windowsShortcuts = WindowsLauncherPlatform.getWindowsShortcutsModule();
        const isProtocolUrl = options.target.startsWith("cqr-launcher://") || options.target.startsWith("amethyst-launcher://");
        const target = isProtocolUrl
            ? `${process.env.WINDIR ?? "C:\\Windows"}\\explorer.exe`
            : options.target;
        const args = isProtocolUrl
            ? options.target
            : options.args;
        return new Promise<void>((resolve, reject) => {
            const shortcutPath = path.join(WindowsLauncherPlatform.StartMenuFolder, `${options.name}.lnk`);
            windowsShortcuts.create(shortcutPath, {
                target,
                args,
                desc: options.description,
                icon: options.icon,
                workingDir: options.workingDir
            }, (err) => {
                if (err) {
                    reject(new Error(`Failed to create shortcut: ${err}`));
                } else {
                    resolve();
                }
            });
        });
    }

    getPaths(): LauncherPaths {
        if (WindowsLauncherPlatform.CachedLauncherPaths)
            return WindowsLauncherPlatform.CachedLauncherPaths;
        const appDataPath: string = process.env.APPDATA ?? path.join(os.homedir(), "AppData", "Roaming");

        WindowsLauncherPlatform.CachedLauncherPaths = {
            cqrPath: `${appDataPath}\\CQR`,
            launcherPath: `${appDataPath}\\CQR\\Launcher`,
            versionsPath: `${appDataPath}\\CQR\\Launcher\\Versions`,
            versionsFilePath: `${appDataPath}\\CQR\\Launcher\\Versions\\versions.json`,
            cachedVersionsFilePath: `${appDataPath}\\CQR\\Launcher\\Versions\\cached_versions.json`,
            profilesFilePath: `${appDataPath}\\CQR\\Launcher\\Profiles\\profiles.json`,
            modsPath: `${appDataPath}\\CQR\\Launcher\\Mods`,
            launcherConfigPath: `${appDataPath}\\CQR\\Launcher\\launcher_config.json`,
            toolsPath: `${appDataPath}\\CQR\\Launcher\\Tools`,
            profileDataPath: `${appDataPath}\\CQR\\Launcher\\ProfileData`
        };

        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.cqrPath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.launcherPath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.versionsPath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.versionsFilePath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.cachedVersionsFilePath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.profilesFilePath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.modsPath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.launcherConfigPath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.toolsPath);
        PathUtils.ValidatePath(WindowsLauncherPlatform.CachedLauncherPaths.profileDataPath);
        return WindowsLauncherPlatform.CachedLauncherPaths;
    }

    private async waitForNewProcess(existingPids: number[], timeoutMs = 45_000): Promise<boolean> {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const current = await getMinecraftProcessIds();
            if (current.some(pid => !existingPids.includes(pid))) return true;
            await sleep(1000);
        }
        return false;
    }

    async runProfile(profile: Profile, version: InstalledVersionModel, onStatus?: (message: string) => void): Promise<void> {
        const status = onStatus ?? (() => {});

        status("Checking if Minecraft is already running...");
        const existingPids = await getMinecraftProcessIds();
        const mcRunning = existingPids.length > 0;

        status("Ensuring version files...");
        await EnsureVersionFiles(version, status);

        if (mcRunning) {
            status("Launching additional Minecraft instance (keeping other instances)...");
            console.log("[WindowsPlatform] Multi-instance launch, existing PIDs:", existingPids);

            const roamingPath = resolveRoamingPath(version.type);
            const state = inspectRoamingState(roamingPath);
            const wantedTarget = path.resolve(resolveProfileDataPath(profile)).toLowerCase();
            const currentTarget = state.kind === "junction" ? state.target.toLowerCase() : null;

            if (!currentTarget || currentTarget === wantedTarget) {
                if (!currentTarget) {
                    await ensureProfileJunction(profile, version.type, status);
                }
            } else {
                console.warn(
                    "[WindowsPlatform] Another profile's data folder is active — " +
                    "new instance shares the currently linked profile data."
                );
            }

            SyncProxyDllForProfile(profile, version, status);

            status("Starting Minecraft executable...");
            LaunchMinecraftDirect(version);

            const started = await this.waitForNewProcess(existingPids);
            if (!started) {
                throw new Error("Failed to start an additional Minecraft instance.");
            }
            return;
        }

        // No running instance — safe to switch registration.
        if (!IsRegistered(version)) {
            status("Unregistering old version...");
            console.log("[WindowsPlatform] Unregistering current version...");
            await UnregisterCurrent();

            status("Registering version...");
            console.log("[WindowsPlatform] Registering version:", version.name);
            await RegisterVersion(version, { unregisterFirst: false });
        }

        await ensureProfileJunction(profile, version.type, status);
        SyncProxyDllForProfile(profile, version, status);

        status("Launching Minecraft...");
        console.log("[WindowsPlatform] Launching Minecraft...");
        LaunchMinecraft(version);

        const started = await this.waitForNewProcess(existingPids);
        if (!started) {
            console.warn("[WindowsPlatform] Protocol launch did not spawn a process, trying direct executable...");
            LaunchMinecraftDirect(version);
            const retryStarted = await this.waitForNewProcess(existingPids);
            if (!retryStarted) {
                throw new Error("Minecraft did not start. Check that the version is correctly installed.");
            }
        }
    }

    static getRegeditModule(): RegeditModule {
        if (WindowsLauncherPlatform.CachedRegedit)
            return WindowsLauncherPlatform.CachedRegedit;

        if (typeof process === "undefined" || process.platform !== "win32") {
            WindowsLauncherPlatform.CachedRegedit = null;
            throw new Error("regedit-rs module is only available on Windows platforms.");
        }

        try {
            WindowsLauncherPlatform.CachedRegedit = window.require("regedit-rs") as RegeditModule;
        } catch (e) {
            throw new Error(`Failed to load regedit-rs module. Ensure it is installed and available in the environment. \n ${e}`);
        }
        return WindowsLauncherPlatform.CachedRegedit;
    }

    static getWindowsShortcutsModule() {
        if (WindowsLauncherPlatform.CachedWindowsShortcuts)
            return WindowsLauncherPlatform.CachedWindowsShortcuts;

        if (typeof process === "undefined" || process.platform !== "win32") {
            WindowsLauncherPlatform.CachedWindowsShortcuts = null;
            throw new Error("windows-shortcuts module is only available on Windows platforms.");
        }

        try {
            WindowsLauncherPlatform.CachedWindowsShortcuts = window.require("windows-shortcuts") as typeof import("windows-shortcuts");
        } catch (e) {
            throw new Error(`Failed to load windows-shortcuts module. Ensure it is installed and available in the environment. \n ${e}`);
        }
        return WindowsLauncherPlatform.CachedWindowsShortcuts;
    }
}
