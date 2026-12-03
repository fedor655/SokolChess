# Renders the Sokol Chess app icon (golden knight on a deep-blue tile) with GDI+.
# Output: assets/icons/icon-{512,192,180,96,64,32}.png, maskable-512.png, favicon.ico
param([string]$OutDir = (Join-Path $PSScriptRoot '..\assets\icons'))
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
New-Item -ItemType Directory -Force $OutDir | Out-Null

function New-RoundRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90); $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure(); return $p
}

function Render-Icon([int]$size, [bool]$maskable) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $g.Clear([System.Drawing.Color]::Transparent)
    $s = [single]$size

    # tile
    if ($maskable) { $tile = New-Object System.Drawing.Drawing2D.GraphicsPath; $tile.AddRectangle((New-Object System.Drawing.RectangleF 0, 0, $s, $s)) }
    else { $tile = New-RoundRect ($s * 0.02) ($s * 0.02) ($s * 0.96) ($s * 0.96) ($s * 0.2) }
    $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.PointF 0, 0), (New-Object System.Drawing.PointF $s, $s),
        ([System.Drawing.Color]::FromArgb(255, 38, 58, 110)), ([System.Drawing.Color]::FromArgb(255, 14, 17, 34))
    $g.FillPath($bg, $tile)

    # warm glow behind the knight
    $glowPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $glowPath.AddEllipse($s * 0.12, $s * 0.1, $s * 0.76, $s * 0.76)
    $glow = New-Object System.Drawing.Drawing2D.PathGradientBrush $glowPath
    $glow.CenterColor = [System.Drawing.Color]::FromArgb(110, 255, 190, 80)
    $glow.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 255, 190, 80))
    $g.SetClip($tile); $g.FillPath($glow, $glowPath); $g.ResetClip()

    # checker strip at the bottom (a hint of a board)
    $g.SetClip($tile)
    $cells = 8; $cw = $s / $cells; $y0 = $s * 0.83
    for ($i = 0; $i -lt $cells; $i++) {
        $c = if ($i % 2 -eq 0) { [System.Drawing.Color]::FromArgb(70, 238, 215, 176) } else { [System.Drawing.Color]::FromArgb(70, 176, 125, 85) }
        $br = New-Object System.Drawing.SolidBrush $c
        $g.FillRectangle($br, [single]($i * $cw), $y0, [single]$cw, [single]($s * 0.17))
        $br.Dispose()
    }
    $g.ResetClip()

    # knight glyph as a path, centred
    $scale = if ($maskable) { 0.56 } else { 0.74 }
    $family = New-Object System.Drawing.FontFamily 'Segoe UI Symbol'
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $fmt = [System.Drawing.StringFormat]::GenericTypographic
    $path.AddString([string][char]0x265E, $family, 0, [single]($s * $scale), (New-Object System.Drawing.PointF 0, 0), $fmt)
    $b = $path.GetBounds()
    $m = New-Object System.Drawing.Drawing2D.Matrix
    $m.Translate([single]($s / 2 - ($b.X + $b.Width / 2)), [single]($s * 0.47 - ($b.Y + $b.Height / 2)))
    $path.Transform($m)
    $b = $path.GetBounds()

    # shadow
    $sh = $path.Clone(); $sm = New-Object System.Drawing.Drawing2D.Matrix; $sm.Translate([single]($s * 0.012), [single]($s * 0.022)); $sh.Transform($sm)
    $shb = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(120, 0, 0, 0))
    $g.FillPath($shb, $sh)
    # gold fill
    $gold = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.PointF 0, $b.Top), (New-Object System.Drawing.PointF 0, $b.Bottom),
        ([System.Drawing.Color]::FromArgb(255, 255, 226, 130)), ([System.Drawing.Color]::FromArgb(255, 205, 136, 30))
    $g.FillPath($gold, $path)
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 92, 54, 8)), ([single][Math]::Max(1, $s * 0.012))
    $pen.LineJoin = 'Round'
    $g.DrawPath($pen, $path)

    $g.Dispose()
    return $bmp
}

$sizes = 512, 192, 180, 96, 64, 32
foreach ($sz in $sizes) {
    $bmp = Render-Icon $sz $false
    $bmp.Save((Join-Path $OutDir "icon-$sz.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
}
$bmp = Render-Icon 512 $true
$bmp.Save((Join-Path $OutDir 'maskable-512.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()

# favicon.ico with 16/32/48/64/256 PNG frames
$icoSizes = 16, 32, 48, 64, 256
$frames = foreach ($sz in $icoSizes) {
    $bmp = Render-Icon $sz $false
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    , $ms.ToArray()
}
$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $out
$w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$icoSizes.Count)
$offset = 6 + 16 * $icoSizes.Count
for ($i = 0; $i -lt $icoSizes.Count; $i++) {
    $sz = $icoSizes[$i]; $dim = if ($sz -ge 256) { 0 } else { $sz }
    $w.Write([byte]$dim); $w.Write([byte]$dim); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$frames[$i].Length); $w.Write([UInt32]$offset)
    $offset += $frames[$i].Length
}
foreach ($f in $frames) { $w.Write($f) }
$w.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $OutDir 'favicon.ico'), $out.ToArray())
Get-ChildItem $OutDir | Select-Object Name, Length | Format-Table -AutoSize | Out-String
