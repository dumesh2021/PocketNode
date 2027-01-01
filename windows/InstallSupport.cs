using System;
using System.IO;
using System.Collections.Generic;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using Microsoft.Win32;
using System.Text;

internal sealed class MaintenanceLease : IDisposable {
 readonly Mutex mutex;
 MaintenanceLease(Mutex value){mutex=value;}
 public static MaintenanceLease TryAcquire(){
  var m=new Mutex(false,ReleaseInfo.MaintenanceMutex);
  bool taken=false;try{taken=m.WaitOne(0);}catch(AbandonedMutexException){taken=true;}
  if(taken)return new MaintenanceLease(m);m.Dispose();return null;
 }
 public void Dispose(){mutex.ReleaseMutex();mutex.Dispose();}
}
internal sealed class PackageItem {
 public string Name,Hash;
 public long Size;
}
internal static class InstallSupport {
 public static readonly string Home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PocketNode");
 public static readonly string Target=Path.Combine(Home,"app-"+ReleaseInfo.Version);
 public static readonly string Maintenance=Path.Combine(Home,"maintenance");
 public static readonly string Uninstaller=Path.Combine(Maintenance,"PocketNode-Uninstall-"+ReleaseInfo.Version+".exe");
 public static readonly string App=Path.Combine(Target,"PocketNode.exe");
 public static readonly string UninstallKey=@"Software\Microsoft\Windows\CurrentVersion\Uninstall\PocketNode-"+ReleaseInfo.Version;
 const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
 public static string Quoted(string value){return "\""+value+"\"";}
 public static bool Equal(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
 public static bool Exists(string p){return File.Exists(p)||Directory.Exists(p);}
 public static void NoReparse(string p){
  if((File.GetAttributes(p)&FileAttributes.ReparsePoint)!=0)throw new IOException("Linked path refused: "+p);
 }
 public static void CheckDirectory(string p){
  if(!Directory.Exists(p))throw new IOException("Folder unavailable: "+p);
  NoReparse(p);
 }
 public static void EnsureDirectory(string p){
  if(!Directory.Exists(p))Directory.CreateDirectory(p);
  CheckDirectory(p);
 }
 public static void RequireStopped(){
  try{using(var running=EventWaitHandle.OpenExisting(ReleaseInfo.SessionEvent))throw new IOException("Exit Pocket Node completely from the tray before continuing.");}
  catch(WaitHandleCannotBeOpenedException){}
 }
 public static string SafePath(string root,string name){
  if(String.IsNullOrEmpty(name)||name.Length>240||name.StartsWith("/")||name.Contains("\\")||name.Contains(":"))throw new IOException("Invalid package path.");
  foreach(string part in name.Split('/')){
   if(part.Length==0||part=="."||part==".."||part.StartsWith(".")||part.EndsWith(".")||part.EndsWith(" ")||part.IndexOfAny(Path.GetInvalidFileNameChars())>=0)throw new IOException("Invalid package path.");
  }
  string result=Path.GetFullPath(Path.Combine(root,name.Replace('/',Path.DirectorySeparatorChar)));
  if(!result.StartsWith(Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar)+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new IOException("Path outside package.");
  return result;
 }
 // Verify each existing component. Never follow a junction when modifying an installed version.
 public static string CheckedPath(string root,string name){
  CheckDirectory(root);string path=SafePath(root,name),current=root;
  foreach(string part in name.Split('/')){current=Path.Combine(current,part);if(Exists(current))NoReparse(current);}
  return path;
 }
 static HashSet<string> Allowed(){
  var names=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
  using(var stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("package-files.txt"))
  using(var reader=new StreamReader(stream)){
   string line;while((line=reader.ReadLine())!=null){line=line.Trim();if(line.Length==0||line.StartsWith("#"))continue;SafePath(Target,line);if(!names.Add(line))throw new IOException("Duplicate package allowlist entry.");}
  }
  return names;
 }
 public static List<PackageItem> ReadManifest(Stream stream){
  var allow=Allowed();var items=new List<PackageItem>();long total=0;
  // Manifest is intentionally small; the allowlist is embedded in both tools.
  using(var reader=new StreamReader(stream,Encoding.UTF8,true,4096)){
   if(reader.ReadLine()!="PocketNode package v1\t"+ReleaseInfo.Version)throw new IOException("Package version mismatch.");
   string line;while((line=reader.ReadLine())!=null){
    var p=line.Split('\t');long size;
    if(p.Length!=3||p[0].Length!=64||!System.Text.RegularExpressions.Regex.IsMatch(p[0],"^[a-f0-9]{64}$")||!Int64.TryParse(p[1],out size)||size<0||size>128L*1024*1024||!allow.Remove(p[2]))throw new IOException("Invalid or unexpected package entry.");
    SafePath(Target,p[2]);total+=size;if(total>256L*1024*1024)throw new IOException("Package exceeds size limit.");
    items.Add(new PackageItem{Name=p[2],Hash=p[0],Size=size});
   }
  }
  if(allow.Count!=0)throw new IOException("Package manifest is incomplete.");
  return items;
 }
 public static string Hash(Stream input){
  using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(input)).Replace("-","").ToLowerInvariant();
 }
 public static bool Matches(string path,PackageItem item){
  if(!File.Exists(path))return false;
  NoReparse(path);
  if(new FileInfo(path).Length!=item.Size)return false;
  using(var input=File.OpenRead(path))return Hash(input)==item.Hash;
 }
 public static bool SameFile(string a,string b){
  if(!File.Exists(a)||!File.Exists(b))return false;NoReparse(a);NoReparse(b);
  using(var x=File.OpenRead(a))using(var y=File.OpenRead(b))return x.Length==y.Length&&Hash(x)==Hash(y);
 }
 public static List<PackageItem> InstalledManifest(){
  CheckDirectory(Home);CheckDirectory(Target);string path=CheckedPath(Target,ReleaseInfo.ManifestName);
  if(!File.Exists(path)||new FileInfo(path).Length>65536)throw new IOException("Installed package manifest is missing or invalid. No files were removed.");
  using(var f=File.OpenRead(path))return ReadManifest(f);
 }
 public static string[] ShortcutPaths(bool includeDesktop=true){
  string title="Pocket Node "+ReleaseInfo.Version+".lnk";
  var list=new List<string>();
  if(includeDesktop)list.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),title));
  list.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),title));
  return list.ToArray();
 }
 static dynamic Shell(){return Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));}
 public static void CreateShortcuts(bool includeDesktop=true){
  dynamic shell=Shell();
  foreach(string link in ShortcutPaths(includeDesktop)){
   if(Exists(link)){
    NoReparse(link);dynamic existing=shell.CreateShortcut(link);
    if(!Equal((string)existing.TargetPath,App))throw new IOException("An unrelated shortcut already exists: "+link);
    continue;
   }
   dynamic shortcut=shell.CreateShortcut(link);shortcut.TargetPath=App;shortcut.WorkingDirectory=Target;shortcut.Description="Pocket Node "+ReleaseInfo.Version;shortcut.Save();
  }
 }
 public static string StartupCommand(){return Registry.GetValue(@"HKEY_CURRENT_USER\"+RunKey,"Pocket Node","") as string??"";}
 public static void Register(long totalBytes){
  using(var existing=Registry.CurrentUser.OpenSubKey(UninstallKey)){
   if(existing!=null&&!Equal(existing.GetValue("InstallLocation") as string,Target))throw new IOException("Conflicting uninstall registration.");
  }
  using(var k=Registry.CurrentUser.CreateSubKey(UninstallKey)){
   k.SetValue("DisplayName","Pocket Node "+ReleaseInfo.Version);
   k.SetValue("DisplayVersion",ReleaseInfo.Version);k.SetValue("Publisher","Pocket Node");
   k.SetValue("InstallLocation",Target);k.SetValue("DisplayIcon",App);
   k.SetValue("UninstallString",Quoted(Uninstaller));k.SetValue("NoModify",1,RegistryValueKind.DWord);k.SetValue("NoRepair",1,RegistryValueKind.DWord);
   k.SetValue("EstimatedSize",(int)((totalBytes+1023)/1024),RegistryValueKind.DWord);
  }
 }
 public static void RemoveRegistration(List<string> preserved){
  try{
   dynamic shell=Shell();
   foreach(string link in ShortcutPaths()){
    if(!File.Exists(link))continue;
    try{NoReparse(link);dynamic shortcut=shell.CreateShortcut(link);if(Equal((string)shortcut.TargetPath,App))File.Delete(link);else preserved.Add("Unrelated shortcut: "+link);}catch{preserved.Add(link);}
   }
  }catch{preserved.Add("Shortcuts could not be checked.");}
  using(var run=Registry.CurrentUser.OpenSubKey(RunKey,true)){
   if(run!=null&&Equal(run.GetValue("Pocket Node") as string,Quoted(App)+" --background"))run.DeleteValue("Pocket Node",false);
  }
  bool ours=false;
  using(var k=Registry.CurrentUser.OpenSubKey(UninstallKey))ours=k!=null&&Equal(k.GetValue("InstallLocation") as string,Target)&&Equal(k.GetValue("UninstallString") as string,Quoted(Uninstaller));
  if(ours)Registry.CurrentUser.DeleteSubKeyTree(UninstallKey,false);
 }
}
