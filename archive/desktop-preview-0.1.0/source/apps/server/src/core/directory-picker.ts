import { execFile } from 'node:child_process';
import { platform } from 'node:process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const windowsDialog = (title:string)=>Buffer.from(`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
try {
    $dialog.Description = '${title}'
    if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
        [Console]::Write($dialog.SelectedPath)
    }
} finally {
    $dialog.Dispose()
}
`, 'utf16le').toString('base64');

export async function pickDirectory(purpose:'project'|'legacy'|'default'='project'): Promise<string | null> {
  const title=purpose==='legacy'?'选择旧版知页程序目录':purpose==='default'?'选择新项目默认目录':'选择学习项目文件夹';
  const options = { timeout: 120000, encoding: 'utf8' as const };
  if (platform === 'win32') {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', windowsDialog(title)], options);
    return stdout || null;
  }
  const { stdout } = await run('zenity', ['--file-selection', '--directory', '--title='+title], options).catch(error=>{
    if(error.code===1&&!error.stderr)return {stdout:''}; // 用户取消
    throw error;
  });
  return stdout.replace(/\n$/,'') || null;
}
