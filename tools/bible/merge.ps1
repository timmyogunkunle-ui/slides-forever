param($ScanA, $ScanB, $OutFile, $Title)
# Merge two cleaned scans of the same translation: keep scan A's verse unless it is poor and scan B's is good.
$a = Get-Content "$ScanA.scores.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$b = Get-Content "$ScanB.scores.json" -Raw -Encoding UTF8 | ConvertFrom-Json
$names = (Get-Content $ScanA -Raw -Encoding UTF8 | ConvertFrom-Json).books | ForEach-Object name
function q($t) { $dq = "[" + [char]0x201C + [char]0x201D + "]"; $sq = "[" + [char]0x2018 + [char]0x2019 + "]"; return $t -replace $dq, [char]34 -replace $sq, "'" }
$used2 = 0; $out = @{}; $poor = 0; $fair = 0; $empty = 0; $lowlist = New-Object System.Collections.ArrayList
for ($i = 0; $i -lt $a.Count; $i++) {
  $x = $a[$i]; $y = $b[$i]; $t = $x[4]; $c = [double]$x[3]
  if (($c -lt 0.4 -or -not $t) -and [double]$y[3] -ge 0.4 -and [double]$y[3] -gt $c + 0.1) { $t = $y[4]; $c = [double]$y[3]; $used2++ }
  $t = q $t
  if (-not $t) { $empty++; [void]$lowlist.Add("$($names[$x[0]]) $($x[1]):$($x[2])  (missing)") }
  elseif ($c -lt 0.2) { $poor++; [void]$lowlist.Add("$($names[$x[0]]) $($x[1]):$($x[2])  $t") }
  elseif ($c -lt 0.4) { $fair++ }
  $key = "$($x[0])"; if (-not $out.ContainsKey($key)) { $out[$key] = [ordered]@{} }
  $ch = "$($x[1])"; if (-not $out[$key].Contains($ch)) { $out[$key][$ch] = New-Object System.Collections.ArrayList }
  if ($t) { [void]$out[$key][$ch].Add([ordered]@{ verse = [int]$x[2]; text = $t }) }
}
$books = for ($bi = 0; $bi -lt 66; $bi++) { [ordered]@{ name = $names[$bi]; chapters = @( foreach ($ch in $out["$bi"].Keys) { [ordered]@{ chapter = [int]$ch; verses = @($out["$bi"][$ch]) } } ) } }
$json = ConvertTo-Json -InputObject ([ordered]@{ translation = $Title; books = @($books) }) -Depth 6 -Compress
[IO.File]::WriteAllText($OutFile, $json, (New-Object System.Text.UTF8Encoding $false))
[IO.File]::WriteAllLines("$OutFile.check.txt", $lowlist, (New-Object System.Text.UTF8Encoding $false))
$total = $a.Count
"verses: $total"
"good:  " + ($total - $poor - $fair - $empty) + ("  ({0:P1})" -f (($total - $poor - $fair - $empty) / $total))
"fair:  $fair"
"poor:  $poor"
"missing (left out): $empty"
"taken from the second scan: $used2"
