# Installs vine from its standalone bundle, which carries its own Node: the
# machine needs neither Node nor npm. Windows x64, in Windows PowerShell 5.1
# or PowerShell 7 (pwsh).
#
#   irm https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 | iex
#
# Each release carries this script beside its bundles (release.yml attaches
# both), so the one people run is the one those bundles were tested with.
#
# What it does: downloads the bundle for this platform from the GitHub release,
# checks its sha256, unpacks it to %LOCALAPPDATA%\vine-context, adds that
# folder's bin to your user PATH (no administrator rights needed), and then
# runs `vine setup`. Running it again replaces the installed bundle with the
# one it downloads.
#
# Settings (environment variables):
#   VINE_VERSION    install this release (e.g. 0.2.3) instead of the latest
#   VINE_BUNDLE     install this local .zip instead of downloading; its
#                   .sha256 is checked when it lies beside it
#   VINE_HOME       where the bundle goes   (default %LOCALAPPDATA%\vine-context)
#   VINE_NO_PATH    set to 1 to leave your PATH alone
#   VINE_NO_SETUP   set to 1 to skip `vine setup`
#   NO_COLOR        set to anything for no colour
#
# To remove it: delete the folder, and take its bin folder out of your user
# PATH (Settings, "Edit environment variables for your account").
#
# Run through `iex`, this script runs in your own PowerShell session: it never
# calls `exit`, which would close the window, and it keeps its settings to
# itself.

function Install-VineContext {
  $ErrorActionPreference = 'Stop'
  # Windows PowerShell 5.1 draws a progress bar so slowly that it slows the download itself.
  $ProgressPreference = 'SilentlyContinue'
  Set-StrictMode -Version 2

  $repo = 'vine-context/vine-context'
  $say = { param($text) Write-Host $text }

  # How it looks: in a console, each step is one line that moves while it works
  # and ends in a mark. Anywhere else (redirected, CI), only whole lines. This
  # file stays plain ASCII: Windows PowerShell 5.1 may read it as Latin-1.
  $live = -not $env:CI
  try { if ([Console]::IsOutputRedirected) { $live = $false } } catch { $live = $false }
  $symbols = [bool]$env:WT_SESSION
  $tick = if ($symbols) { [string][char]0x2713 } else { 'ok' }
  $full = if ($symbols) { [string][char]0x2588 } else { '#' }
  $empty = if ($symbols) { [string][char]0x2591 } else { '-' }
  $green = { param($text) if ($env:NO_COLOR) { Write-Host -NoNewline $text } else { Write-Host -NoNewline -ForegroundColor Green $text } }
  $over = { if ($live) { Write-Host -NoNewline ("`r" + (' ' * 60) + "`r") } }
  $doing = { param($text) if ($live) { & $over; Write-Host -NoNewline "  $text..." } else { Write-Host "...   $text" } }
  $ok = { param($text) if ($live) { & $over; & $green "  $tick"; Write-Host "  $text" } else { Write-Host "ok    $text" } }
  # Downloads a file with a bar. Read by hand, because Invoke-WebRequest's own
  # bar slows the download in Windows PowerShell 5.1.
  $download = {
    param($url, $file)
    $request = [Net.WebRequest]::Create($url)
    $request.UserAgent = 'vine-context-installer'
    $response = $request.GetResponse()
    $in = $null; $out = $null
    try {
      $total = $response.ContentLength
      $in = $response.GetResponseStream()
      $out = [IO.File]::Create($file)
      $buffer = New-Object byte[] 262144
      $have = 0L
      $clock = [Diagnostics.Stopwatch]::StartNew()
      $drawn = -1000L
      while (($n = $in.Read($buffer, 0, $buffer.Length)) -gt 0) {
        $out.Write($buffer, 0, $n)
        $have += $n
        if ($live -and $total -gt 1MB -and ($clock.ElapsedMilliseconds - $drawn) -ge 150) {
          $drawn = $clock.ElapsedMilliseconds
          $done = [int][Math]::Floor($have * 20 / $total)
          Write-Host -NoNewline "`r  Downloading "
          & $green (($full * $done) + ($empty * (20 - $done)))
          Write-Host -NoNewline (' {0} of {1} MB ' -f [Math]::Floor($have / 1MB), [Math]::Floor($total / 1MB))
        }
      }
      if ($total -gt 0 -and $have -ne $total) { throw "the connection closed after $have of $total bytes" }
    } finally {
      if ($out) { $out.Dispose() }
      if ($in) { $in.Dispose() }
      $response.Dispose()
    }
  }
  $npxHint = 'With Node 20 or later: npx vine-context setup'

  # A 32-bit PowerShell on 64-bit Windows reports x86, and the real one here.
  $arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  if ($arch -ne 'AMD64') { throw "install: no bundle for Windows on $arch yet. $npxHint" }
  $name = 'vine-context-win32-x64.zip'

  if (-not $env:LOCALAPPDATA -and -not $env:VINE_HOME) { throw 'install: LOCALAPPDATA is not set. Set VINE_HOME to where vine should go.' }
  $home_ = if ($env:VINE_HOME) { $env:VINE_HOME } else { Join-Path $env:LOCALAPPDATA 'vine-context' }
  $home_ = [IO.Path]::GetFullPath($home_).TrimEnd('\')
  $bin = Join-Path $home_ 'bin'

  # GitHub takes TLS 1.2 or later, which Windows PowerShell 5.1 may not offer by default.
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }

  $work = Join-Path ([IO.Path]::GetTempPath()) ("vine-install-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work | Out-Null
  $staged = $null
  try {
    $sumFile = Join-Path $work 'sum'
    if ($env:VINE_BUNDLE) {
      if (-not (Test-Path -LiteralPath $env:VINE_BUNDLE -PathType Leaf)) { throw "install: $($env:VINE_BUNDLE) is not a file" }
      $archive = (Resolve-Path -LiteralPath $env:VINE_BUNDLE).ProviderPath
      if (Test-Path -LiteralPath "$archive.sha256" -PathType Leaf) { Copy-Item -LiteralPath "$archive.sha256" -Destination $sumFile }
    } else {
      $base = if ($env:VINE_VERSION) { "https://github.com/$repo/releases/download/v$($env:VINE_VERSION)" } else { "https://github.com/$repo/releases/latest/download" }
      $archive = Join-Path $work $name
      & $doing 'Downloading'
      try { & $download "$base/$name" $archive } catch { & $over; throw "install: couldn't download $base/$name ($($_.Exception.GetBaseException().Message))" }
      try { Invoke-WebRequest -UseBasicParsing -Uri "$base/$name.sha256" -OutFile $sumFile } catch { throw "install: couldn't download $base/$name.sha256 ($($_.Exception.Message))" }
      & $ok ("Downloaded Vine ({0} MB)" -f [Math]::Floor((Get-Item -LiteralPath $archive).Length / 1MB))
    }

    if (Test-Path -LiteralPath $sumFile) {
      $expected = ((Get-Content -LiteralPath $sumFile -Raw).Trim() -split '\s+')[0].ToLowerInvariant()
      $actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
      if ($expected -ne $actual) { throw "install: the bundle's sha256 is $actual, and $expected was expected. Nothing was installed." }
      & $ok 'Checked the download'
    } else {
      & $say "No .sha256 beside $archive`: installing it unchecked."
    }

    # Only ever replace a folder this script made.
    if ((Test-Path -LiteralPath $home_) -and -not (Test-Path -LiteralPath (Join-Path $home_ 'VERSION') -PathType Leaf)) {
      throw "install: $home_ exists and isn't a vine bundle. Move it away, or set VINE_HOME to another place."
    }

    # Unpack beside the destination, so the swap is a rename on one volume.
    $parent = Split-Path -Parent $home_
    New-Item -ItemType Directory -Force -Path $parent | Out-Null
    $staged = "$home_.new.$PID"
    if (Test-Path -LiteralPath $staged) { Remove-Item -LiteralPath $staged -Recurse -Force }
    New-Item -ItemType Directory -Path $staged | Out-Null
    & $doing 'Unpacking'
    # .NET's own unzip: far quicker than Expand-Archive in Windows PowerShell 5.1.
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($archive, $staged)
    & $over
    $newCmd = Join-Path $staged 'vine-context\bin\vine.cmd'
    if (-not (Test-Path -LiteralPath $newCmd -PathType Leaf)) { throw 'install: the bundle has no vine-context\bin\vine.cmd. Nothing was installed.' }
    $null = & $newCmd --version
    if ($LASTEXITCODE -ne 0) { throw "install: the bundled vine doesn't run on this machine. Nothing was installed." }

    # Windows won't rename a folder while any file in it is open. Antivirus and
    # the search indexer open new and just-run files (the node.exe that
    # `--version` ran above) for a moment, so a rename can fail and then work a
    # second later. Each one is tried for about 20 seconds; a vine that is
    # still running holds its files longer than that.
    $move = {
      param($from, $to)
      $delays = @(100, 250, 500, 1000, 1000, 2000, 2000, 3000, 3000, 4000, 4000)
      $waited = $false
      foreach ($delay in $delays + @($null)) {
        try { [IO.Directory]::Move($from, $to); return } catch {
          if ($null -eq $delay) { throw }
          if (-not $waited -and $delay -ge 1000) { & $over; & $say "Waiting for Windows to let go of $from ..."; $waited = $true }
          Start-Sleep -Milliseconds $delay
        }
      }
    }
    $why = { param($err) $e = $err.Exception; while ($e.InnerException) { $e = $e.InnerException }; $e.Message }

    $previous = Join-Path $staged 'previous'
    if (Test-Path -LiteralPath $home_) {
      try { & $move $home_ $previous } catch {
        throw "install: couldn't move the installed vine aside, most likely because it is running ($(& $why $_)). Close the agents that use vine, stop ``vine up`` if it runs, and run this again. Nothing was changed."
      }
    }
    try { & $move (Join-Path $staged 'vine-context') $home_ } catch {
      $reason = & $why $_
      if (Test-Path -LiteralPath $previous) { & $move $previous $home_ }
      throw "install: couldn't put the bundle at $home_ ($reason). The earlier one is back in place."
    }
    Remove-Item -LiteralPath $staged -Recurse -Force -ErrorAction SilentlyContinue
    $staged = $null
    $version = (Get-Content -LiteralPath (Join-Path $home_ 'VERSION') -Raw).Trim()
    & $ok "Installed vine $version ($home_)"
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
    if ($staged) { Remove-Item -LiteralPath $staged -Recurse -Force -ErrorAction SilentlyContinue }
  }

  # What is left for the person to do, said last.
  $left = $null
  $same = { param($a, $b) $a.TrimEnd('\') -ieq $b.TrimEnd('\') }
  if ($env:VINE_NO_PATH -eq '1') {
    & $say "Your PATH is left alone (VINE_NO_PATH). vine is $bin\vine.cmd"
  } else {
    # The user PATH as stored, with any %VARIABLES% in it unexpanded, so writing it back changes nothing else.
    $key = Get-Item -LiteralPath 'HKCU:\Environment'
    $stored = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
    $entries = @($stored -split ';' | Where-Object { $_ -ne '' })
    if (-not ($entries | Where-Object { & $same ([Environment]::ExpandEnvironmentVariables($_)) $bin })) {
      $kind = if ($stored -and $key.GetValueKind('Path') -eq [Microsoft.Win32.RegistryValueKind]::String) { 'String' } else { 'ExpandString' }
      # First in the user PATH, so it comes before a vine npm installed (%APPDATA%\npm).
      New-ItemProperty -LiteralPath 'HKCU:\Environment' -Name 'Path' -Value ((@($bin) + $entries) -join ';') -PropertyType $kind -Force | Out-Null
      # Tells Explorer, and so the terminals opened from now on, that the environment changed.
      [Environment]::SetEnvironmentVariable('VINE_INSTALL_REFRESH', '1', 'User')
      [Environment]::SetEnvironmentVariable('VINE_INSTALL_REFRESH', $null, 'User')
      & $ok 'Added vine to your PATH'
      $left = 'Open a new terminal, so it finds vine.'
    }
    # What a new terminal will run as `vine`: the system PATH comes first, then the user's.
    $fresh = @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User')) -join ';'
    $first = $null
    foreach ($dir in ($fresh -split ';' | Where-Object { $_ -ne '' })) {
      $dir = [Environment]::ExpandEnvironmentVariables($dir)
      $hit = @('vine.exe', 'vine.cmd', 'vine.bat') | ForEach-Object { Join-Path $dir $_ } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
      if ($hit) { $first = $hit; break }
    }
    if ($first -and -not (& $same (Split-Path -Parent $first) $bin)) {
      $left = "Another vine comes first on your PATH: $first`nRemove that one (npm uninstall -g vine-context, if npm installed it), or it will keep being the one that runs."
    }
  }
  # This session finds it now, whatever the PATH says.
  if (-not (@($env:Path -split ';') | Where-Object { & $same $_ $bin })) { $env:Path = "$bin;$env:Path" }

  if ($env:VINE_NO_SETUP -eq '1') {
    if ($left) { & $say ''; & $say $left }
    & $say ''
    & $say 'Next: vine setup'
    return
  }
  & $say ''
  & (Join-Path $bin 'vine.cmd') setup
  if ($left) { & $say $left }
}

try { Install-VineContext } finally { Remove-Item -Path Function:\Install-VineContext -ErrorAction SilentlyContinue }
