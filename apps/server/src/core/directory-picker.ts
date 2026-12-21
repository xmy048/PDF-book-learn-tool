import { execFile } from 'node:child_process';
import { platform } from 'node:process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const windowsDialog = Buffer.from(`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
try {
    $dialog.Description = '选择学习项目文件夹'
    if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write($dialog.SelectedPath)
    }
} finally {
    $dialog.Dispose()
}
`, 'utf16le').toString('base64');

export async function pickDirectory(): Promise<string | null> {
  const options = { timeout: 120000, encoding: 'utf8' as const };
  if (platform === 'win32') {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', windowsDialog], options);
    return stdout || null;
  }
  const { stdout } = await run('zenity', ['--file-selection', '--directory', '--title=选择学习项目文件夹'], options);
  return stdout.trim() || null;
}
