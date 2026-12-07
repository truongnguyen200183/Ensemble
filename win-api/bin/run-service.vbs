Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
winDir = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
logDir = shell.ExpandEnvironmentStrings("%USERPROFILE%\.ensemble-win")
If Not fso.FolderExists(logDir) Then fso.CreateFolder(logDir)
logFile = logDir & "\win-api-service.log"
shell.CurrentDirectory = winDir
shell.Run "cmd /c npm start >> """ & logFile & """ 2>&1", 0, False
