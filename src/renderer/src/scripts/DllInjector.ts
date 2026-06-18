import { confirmAction } from "@renderer/popups/ConfirmPopup";
import { useAppStore } from "@renderer/states/AppStore";
import { Profile } from "./Profiles";

const child = window.require("child_process") as typeof import("child_process");
const fs = window.require("fs") as typeof import("fs");
const path = window.require("path") as typeof import("path");
const os = window.require("os") as typeof import("os");

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function runPowerShellFile(scriptPath: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const proc = child.spawn(
            "powershell",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath],
            { encoding: "utf-8" } as any
        );
        let stdout = "";
        let stderr = "";
        proc.stdout?.on("data", (d: string | Buffer) => { stdout += d.toString(); });
        proc.stderr?.on("data", (d: string | Buffer) => { stderr += d.toString(); });
        proc.on("error", reject);
        proc.on("close", (code) => {
            if (code !== 0) {
                reject(new Error(stderr.trim() || stdout.trim() || `PowerShell exited with code ${code}`));
                return;
            }
            resolve(stdout.trim());
        });
    });
}

export async function getMinecraftProcessIds(): Promise<number[]> {
    try {
        const script = [
            "$procs = Get-Process -Name 'Minecraft.Windows' -ErrorAction SilentlyContinue",
            "if ($procs) { ($procs | Select-Object -ExpandProperty Id) -join ',' }",
        ].join("; ");
        const output = await new Promise<string>((resolve, reject) => {
            const proc = child.spawn(
                "powershell",
                ["-NoProfile", "-NonInteractive", "-Command", script],
                { encoding: "utf-8" } as any
            );
            let stdout = "";
            proc.stdout?.on("data", (d: string | Buffer) => { stdout += d.toString(); });
            proc.on("error", reject);
            proc.on("close", () => resolve(stdout.trim()));
        });
        if (!output) return [];
        return output.split(",").map(s => parseInt(s.trim(), 10)).filter(n => !Number.isNaN(n) && n > 0);
    } catch {
        return [];
    }
}

function normalizePath(p: string): string {
    return path.resolve(p).replace(/\\/g, "\\").toLowerCase();
}

/** Finds a Minecraft.Windows PID whose executable lives in `versionInstallPath`. */
async function findProcessForVersion(versionInstallPath: string, existingPids: number[]): Promise<number | null> {
    const targetDir = normalizePath(versionInstallPath);
    const script = [
        `$target = '${targetDir.replace(/'/g, "''")}'`,
        `$existing = @(${existingPids.length ? existingPids.join(",") : "-1"})`,
        `$procs = Get-CimInstance Win32_Process -Filter "Name='Minecraft.Windows.exe'"`,
        "foreach ($p in $procs) {",
        "  $exe = $p.ExecutablePath",
        "  if (-not $exe) { continue }",
        "  $dir = [System.IO.Path]::GetDirectoryName($exe).ToLower()",
        "  if ($dir -eq $target -and $existing -notcontains $p.ProcessId) {",
        "    Write-Output $p.ProcessId",
        "    exit 0",
        "  }",
        "}",
        "foreach ($p in $procs) {",
        "  if ($existing -notcontains $p.ProcessId) {",
        "    Write-Output $p.ProcessId",
        "    exit 0",
        "  }",
        "}",
    ].join("\n");

    try {
        const tmpScript = path.join(os.tmpdir(), `cqr-inject-find-${Date.now()}.ps1`);
        fs.writeFileSync(tmpScript, script, "utf-8");
        const output = await runPowerShellFile(tmpScript);
        fs.rmSync(tmpScript, { force: true });
        const pid = parseInt(output.split("\n")[0]?.trim() ?? "", 10);
        return Number.isNaN(pid) || pid <= 0 ? null : pid;
    } catch (e) {
        console.warn("[DllInjector] findProcessForVersion failed:", e);
        return null;
    }
}

/** Waits for a new Minecraft process tied to the launched version folder. */
export async function waitForNewMinecraftProcess(
    existingPids: number[],
    versionInstallPath?: string,
    timeoutMs = 120_000
): Promise<number | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (versionInstallPath) {
            const pid = await findProcessForVersion(versionInstallPath, existingPids);
            if (pid) {
                await sleep(4000);
                return pid;
            }
        } else {
            const current = await getMinecraftProcessIds();
            const fresh = current.filter(pid => !existingPids.includes(pid));
            if (fresh.length > 0) {
                await sleep(4000);
                return fresh[fresh.length - 1];
            }
        }
        await sleep(1500);
    }
    return null;
}

async function injectDllIntoProcess(pid: number, dllPath: string): Promise<{ ok: boolean; detail: string }> {
    const resolved = path.resolve(dllPath);
    if (!fs.existsSync(resolved)) {
        return { ok: false, detail: `DLL introuvable: ${resolved}` };
    }

    const script = `
param([int]$TargetPid, [string]$DllPath)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class CqrInjector {
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, int dwProcessId);
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern IntPtr VirtualAllocEx(IntPtr hProcess, IntPtr lpAddress, uint dwSize, uint flAllocationType, uint flProtect);
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool WriteProcessMemory(IntPtr hProcess, IntPtr lpBaseAddress, byte[] lpBuffer, uint nSize, out UIntPtr lpNumberOfBytesWritten);
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern IntPtr GetProcAddress(IntPtr hModule, string lpProcName);
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern IntPtr GetModuleHandle(string lpModuleName);
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern IntPtr CreateRemoteThread(IntPtr hProcess, IntPtr lpThreadAttributes, uint dwStackSize, IntPtr lpStartAddress, IntPtr lpParameter, uint dwCreationFlags, IntPtr lpThreadId);
    [DllImport("kernel32.dll", SetLastError=true)]
    public static extern bool CloseHandle(IntPtr hObject);
}
"@
$hProcess = [CqrInjector]::OpenProcess(0x1F0FFF, $false, $TargetPid)
if ($hProcess -eq [IntPtr]::Zero) { Write-Output "FAIL:OpenProcess"; exit 1 }
$dllPathBytes = [System.Text.Encoding]::ASCII.GetBytes($DllPath + [char]0)
$allocMem = [CqrInjector]::VirtualAllocEx($hProcess, [IntPtr]::Zero, [uint32]$dllPathBytes.Length, 0x3000, 0x40)
if ($allocMem -eq [IntPtr]::Zero) { [CqrInjector]::CloseHandle($hProcess); Write-Output "FAIL:VirtualAllocEx"; exit 1 }
$bytesWritten = [UIntPtr]::Zero
$result = [CqrInjector]::WriteProcessMemory($hProcess, $allocMem, $dllPathBytes, [uint32]$dllPathBytes.Length, [ref]$bytesWritten)
if (-not $result) { [CqrInjector]::CloseHandle($hProcess); Write-Output "FAIL:WriteProcessMemory"; exit 1 }
$loadLibAddr = [CqrInjector]::GetProcAddress([CqrInjector]::GetModuleHandle("kernel32.dll"), "LoadLibraryA")
if ($loadLibAddr -eq [IntPtr]::Zero) { [CqrInjector]::CloseHandle($hProcess); Write-Output "FAIL:GetProcAddress"; exit 1 }
$hThread = [CqrInjector]::CreateRemoteThread($hProcess, [IntPtr]::Zero, 0, $loadLibAddr, $allocMem, 0, [IntPtr]::Zero)
if ($hThread -eq [IntPtr]::Zero) { [CqrInjector]::CloseHandle($hProcess); Write-Output "FAIL:CreateRemoteThread"; exit 1 }
[CqrInjector]::CloseHandle($hProcess)
Write-Output "OK"
`.trim();

    const tmpScript = path.join(os.tmpdir(), `cqr-inject-${Date.now()}.ps1`);
    fs.writeFileSync(tmpScript, script, "utf-8");

    try {
        const output = await new Promise<string>((resolve, reject) => {
            const proc = child.spawn(
                "powershell",
                ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", tmpScript, "-TargetPid", String(pid), "-DllPath", resolved],
                { encoding: "utf-8" } as any
            );
            let stdout = "";
            let stderr = "";
            proc.stdout?.on("data", (d: string | Buffer) => { stdout += d.toString(); });
            proc.stderr?.on("data", (d: string | Buffer) => { stderr += d.toString(); });
            proc.on("error", reject);
            proc.on("close", (code) => {
                if (code !== 0) {
                    reject(new Error(stderr.trim() || stdout.trim() || `PowerShell exited with code ${code}`));
                    return;
                }
                resolve(stdout.trim());
            });
        });
        const lines = output.split("\n").map(l => l.trim()).filter(Boolean);
        const last = lines[lines.length - 1] ?? "";
        if (last === "OK") return { ok: true, detail: "OK" };
        return { ok: false, detail: last || output };
    } catch (e) {
        return { ok: false, detail: (e as Error).message };
    } finally {
        fs.rmSync(tmpScript, { force: true });
    }
}

/**
 * Injects each DLL configured on the profile into the newly launched Minecraft process.
 */
export async function injectProfileDlls(
    profile: Profile,
    existingPids: number[],
    versionInstallPath: string
): Promise<void> {
    const dlls = profile.inject_dlls?.filter(p => p.trim().length > 0) ?? [];
    if (dlls.length === 0) return;

    const pid = await waitForNewMinecraftProcess(existingPids, versionInstallPath);
    if (!pid) {
        useAppStore.getState().setError(
            "Minecraft n'a pas démarré — injection DLL annulée. Vérifie que le jeu se lance correctement."
        );
        return;
    }

    for (let i = 0; i < dlls.length; i++) {
        const dllPath = path.resolve(dlls[i]);
        const label = path.basename(dllPath);
        let success = false;
        let lastDetail = "";

        while (!success) {
            const result = await injectDllIntoProcess(pid, dllPath);
            success = result.ok;
            lastDetail = result.detail;

            if (success) {
                await confirmAction({
                    title: "Injection DLL réussie",
                    message: `DLL ${i + 1}/${dlls.length} injectée (PID ${pid}):\n${label}`,
                    confirmText: "Continuer",
                    cancelText: "OK",
                });
                break;
            }

            const retry = await confirmAction({
                title: "Échec injection DLL",
                message: `Impossible d'injecter ${label} (${i + 1}/${dlls.length}).\n${lastDetail}\n\nRéessayer ?`,
                confirmText: "Réessayer",
                cancelText: "Ignorer",
            });

            if (!retry) break;
            await sleep(3000);
        }
    }
}
