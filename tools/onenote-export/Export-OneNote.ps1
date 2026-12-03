<#
.SYNOPSIS
  Exports OneNote notebooks (open in desktop OneNote) to a folder that JNote can import.

.DESCRIPTION
  Writes:
    hierarchy.xml                         notebooks > section groups > sections > pages
    pages\<page id>.xml                   each page's content as OneNote gives it
    binaries\<page id>\<callback id>      each picture / attached file, as raw bytes
    export-log.txt                        anything that went wrong
  Read-only: nothing in OneNote is changed. Safe to re-run: pages already exported are skipped
  (use -Force to export everything again).

.PARAMETER OutDir    Where to write the export. Default: .\onenote-export
.PARAMETER Notebook  Only these notebooks (by name). Default: all open notebooks.
.PARAMETER Force     Re-export pages that already exist in OutDir.
.PARAMETER Backup    Also save an untouched copy of each notebook as .onepkg and PDF in OutDir\backup
                     (the safety copy to keep before retiring OneNote). Can take a long time for large notebooks.

.EXAMPLE
  .\Export-OneNote.ps1 -Notebook "Small test notebook"
  .\Export-OneNote.ps1 -OutDir D:\onenote-dump
#>
[CmdletBinding()]
param(
  [string]$OutDir = (Join-Path (Get-Location) 'onenote-export'),
  [string[]]$Notebook,
  [switch]$Force,
  [switch]$Backup
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding $false

# Same rule as JNote: file names are made from OneNote ids by replacing unusual characters.
function Get-Key([string]$id) { return ($id -replace '[^A-Za-z0-9._-]', '_') }

$logPath = Join-Path $OutDir 'export-log.txt'
function Write-Log([string]$msg) {
  Write-Warning $msg
  Add-Content -Path $logPath -Value ("{0}  {1}" -f (Get-Date -Format s), $msg) -Encoding UTF8
}

New-Item -ItemType Directory -Force -Path (Join-Path $OutDir 'pages'), (Join-Path $OutDir 'binaries') | Out-Null

$one = New-Object -ComObject OneNote.Application

# 4 = hsPages. Returns the whole tree down to pages.
$hierXml = ''
$one.GetHierarchy('', 4, [ref]$hierXml)
[xml]$hier = $hierXml
$ns = New-Object System.Xml.XmlNamespaceManager($hier.NameTable)
$ns.AddNamespace('one', $hier.DocumentElement.NamespaceURI)

# Keep only the wanted notebooks in hierarchy.xml, so JNote's page counts match what was exported.
if ($Notebook) {
  foreach ($nb in @($hier.SelectNodes('//one:Notebook', $ns))) {
    if ($Notebook -notcontains $nb.name) { [void]$nb.ParentNode.RemoveChild($nb) }
  }
  if (-not $hier.SelectNodes('//one:Notebook', $ns).Count) {
    throw "No open notebook is called: $($Notebook -join ', '). Open it in OneNote first."
  }
}
[IO.File]::WriteAllText((Join-Path $OutDir 'hierarchy.xml'), $hier.OuterXml, $utf8)

if ($Backup) {
  $backupDir = Join-Path $OutDir 'backup'
  New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
  foreach ($nb in @($hier.SelectNodes('//one:Notebook', $ns))) {
    $safe = ($nb.name -replace '[\\/:*?"<>|]', '_')
    # 1 = pfOneNotePackage (.onepkg, can be re-opened in OneNote), 3 = pfPDF.
    foreach ($fmt in @(@{ n = 1; ext = 'onepkg' }, @{ n = 3; ext = 'pdf' })) {
      $target = Join-Path $backupDir "$safe.$($fmt.ext)"
      if ((Test-Path $target) -and -not $Force) { continue }
      Write-Host "Backup: $($nb.name) -> $target"
      try { $one.Publish($nb.ID, $target, $fmt.n, '') } catch { Write-Log "Backup of '$($nb.name)' as $($fmt.ext) failed: $($_.Exception.Message)" }
    }
  }
}

$pages = @($hier.SelectNodes('//one:Page', $ns))
Write-Host ("Exporting {0} pages to {1}" -f $pages.Count, $OutDir)
$i = 0; $failed = 0; $files = 0
foreach ($p in $pages) {
  $i++
  $id = $p.ID
  $key = Get-Key $id
  $pageFile = Join-Path $OutDir "pages\$key.xml"
  Write-Progress -Activity 'Exporting OneNote' -Status "$i of $($pages.Count): $($p.name)" -PercentComplete (100 * $i / $pages.Count)
  if ((Test-Path $pageFile) -and -not $Force) { continue }
  try {
    # 0 = piBasic: page structure and text; pictures and files are fetched separately below.
    $xml = ''
    $one.GetPageContent($id, [ref]$xml, 0)

    [xml]$pg = $xml
    $pns = New-Object System.Xml.XmlNamespaceManager($pg.NameTable)
    $pns.AddNamespace('one', $pg.DocumentElement.NamespaceURI)
    $binDir = Join-Path $OutDir "binaries\$key"
    foreach ($cb in @($pg.SelectNodes('//one:CallbackID', $pns))) {
      $cbId = $cb.callbackID
      if (-not $cbId) { continue }
      $target = Join-Path $binDir (Get-Key $cbId)
      try {
        $b64 = ''
        $one.GetBinaryPageContent($id, $cbId, [ref]$b64)
        New-Item -ItemType Directory -Force -Path $binDir | Out-Null
        [IO.File]::WriteAllBytes($target, [Convert]::FromBase64String($b64))
        $files++
      } catch {
        # Attached files can often still be copied from OneNote's local cache.
        $path = $cb.ParentNode.pathCache
        if ($path -and (Test-Path $path)) {
          New-Item -ItemType Directory -Force -Path $binDir | Out-Null
          Copy-Item $path $target -Force
          $files++
        } else {
          Write-Log "Page '$($p.name)' ($id): could not get file $cbId. $($_.Exception.Message)"
        }
      }
    }
    # Written last, so an interrupted page is exported again next time.
    [IO.File]::WriteAllText($pageFile, $xml, $utf8)
  } catch {
    $failed++
    Write-Log "Page '$($p.name)' ($id): $($_.Exception.Message)"
  }
}
Write-Progress -Activity 'Exporting OneNote' -Completed
Write-Host ("Done. {0} pages, {1} pictures/files, {2} page(s) failed. See export-log.txt if any failed." -f $pages.Count, $files, $failed)
Write-Host "Now open JNote > Import and choose: $OutDir"
