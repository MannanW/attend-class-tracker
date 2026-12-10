$path = "src/routes/_app/timetable-import.tsx"
$c = [System.IO.File]::ReadAllText($path)
$c = $c.Replace("void void navigate(", "void navigate(")
$c = $c.Replace("const subjectIdByCode = new Map<string, string>();`n      const subjectIdByCode = new Map<string, string>();", "const subjectIdByCode = new Map<string, string>();")
[System.IO.File]::WriteAllText($path, $c, (New-Object System.Text.UTF8Encoding $false))
Write-Host "done"
