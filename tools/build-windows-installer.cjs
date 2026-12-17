'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
const packageName = packageJson.name;
const defaultBundle = path.join(repo, 'dist', `${packageName}-windows-x64`);
const defaultOutput = path.join(repo, 'dist', `${packageName}-windows-x64-setup-${packageJson.version}.exe`);

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readBundle(bundle) {
  const manifestPath = path.join(bundle, 'bundle-manifest.json');
  const appPackagePath = path.join(bundle, 'resources', 'app', 'package.json');
  const required = ['electron.exe', 'run.cmd', manifestPath, appPackagePath];
  for (const file of required) if (!fs.existsSync(path.isAbsolute(file) ? file : path.join(bundle, file))) throw new Error(`Windows bundle file is missing: ${file}`);
  const manifest = readJson(manifestPath);
  const appPackage = readJson(appPackagePath);
  if (manifest.platform !== 'win32-x64' || appPackage.name !== packageName || !manifest.sourceRevision) throw new Error('Windows bundle metadata is invalid.');
  return { manifest, appPackage, manifestPath };
}

function renderInstallerScript({ version, bundle, outputDir, outputBaseName } = {}) {
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(version || ''))) throw new TypeError('version must be a semantic version');
  if (!bundle || !outputDir) throw new TypeError('bundle and outputDir are required');
  outputBaseName ||= `interviewcoder-local-rebuild-windows-x64-setup-${version}`;
  return [
    '#define AppName "InterviewCoder Local Rebuild"',
    `#define AppVersion "${version}"`,
    '[Setup]',
    'AppId={{B2A8A7B5-1F8B-4A1D-8F0A-0E7F5C52F3AD}',
    'AppName={#AppName}',
    'AppVersion={#AppVersion}',
    'AppPublisher=InterviewCoder Local Rebuild',
    'DefaultDirName={localappdata}\\Programs\\InterviewCoder Local Rebuild',
    'DefaultGroupName={#AppName}',
    'DisableProgramGroupPage=yes',
    'PrivilegesRequired=lowest',
    'ArchitecturesAllowed=x64compatible',
    'ArchitecturesInstallIn64BitMode=x64compatible',
    'Uninstallable=yes',
    'WizardStyle=modern',
    'Compression=lzma2/ultra64',
    'SolidCompression=yes',
    'OutputDir={#OutputDir}',
    'OutputBaseFilename={#OutputBaseName}',
    '',
    '[Files]',
    'Source: "{#BundleDir}\\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs',
    '',
    '[Icons]',
    'Name: "{group}\\InterviewCoder Local Rebuild"; Filename: "{app}\\electron.exe"; Parameters: """{app}\\resources\\app"""; WorkingDir: "{app}"',
    'Name: "{userdesktop}\\InterviewCoder Local Rebuild"; Filename: "{app}\\electron.exe"; Parameters: """{app}\\resources\\app"""; WorkingDir: "{app}"',
    '',
    '[Run]',
    'Filename: "{app}\\electron.exe"; Parameters: """{app}\\resources\\app"""; WorkingDir: "{app}"; Description: "Launch InterviewCoder Local Rebuild"; Flags: nowait postinstall skipifsilent',
    '',
  ].join('\r\n');
}

function findInnoSetupCompiler() {
  const candidates = [
    process.env.CODING_HELP_INNO_SETUP,
    process.env.ISCC,
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Inno Setup 6', 'ISCC.exe') : null,
    process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Inno Setup 6', 'ISCC.exe') : null,
    'ISCC.exe',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate === 'ISCC.exe' || fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Inno Setup compiler was not found. Install Inno Setup 6 or set CODING_HELP_INNO_SETUP.');
}

function buildInstaller(bundle = process.env.CODING_HELP_BUNDLE_DIR || defaultBundle, output = process.env.CODING_HELP_INSTALLER_FILE || defaultOutput, options = {}) {
  bundle = path.resolve(bundle);
  output = path.resolve(output);
  const { manifest, appPackage, manifestPath } = readBundle(bundle);
  const outputDir = path.dirname(output);
  const outputBaseName = path.basename(output, path.extname(output));
  fs.mkdirSync(outputDir, { recursive: true });
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), `${packageName}-installer-`));
  const scriptPath = path.join(stage, 'installer.iss');
  fs.writeFileSync(scriptPath, renderInstallerScript({ version: appPackage.version, bundle, outputDir, outputBaseName }), 'utf8');
  const compiler = options.compiler || findInnoSetupCompiler();
  const args = [`/DAppVersion=${appPackage.version}`, `/DBundleDir=${bundle}`, `/DOutputDir=${outputDir}`, `/DOutputBaseName=${outputBaseName}`, scriptPath];
  try {
    (options.runCompiler || ((file, script, compilerArgs) => execFileSync(file, compilerArgs, { stdio: 'inherit' })))(compiler, scriptPath, args);
    if (!fs.existsSync(output)) throw new Error(`Inno Setup did not create the installer: ${output}`);
    const installerManifest = {
      schemaVersion: 1,
      product: 'InterviewCoder Local Rebuild',
      platform: 'win32-x64',
      version: appPackage.version,
      sourceRevision: manifest.sourceRevision,
      bundleManifestSha256: sha256(manifestPath),
      installer: path.basename(output),
      bytes: fs.statSync(output).size,
      sha256: sha256(output),
    };
    const installerManifestPath = `${output}.manifest.json`;
    fs.writeFileSync(installerManifestPath, `${JSON.stringify(installerManifest, null, 2)}\n`);
    return { output, manifest: installerManifest, manifestPath: installerManifestPath };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const result = buildInstaller(process.argv[2], process.argv[3]);
  console.log(`Windows installer created: ${result.output}`);
  console.log(`Installer manifest: ${result.manifestPath}`);
}

module.exports = { buildInstaller, findInnoSetupCompiler, renderInstallerScript, readBundle, defaultBundle, defaultOutput };
