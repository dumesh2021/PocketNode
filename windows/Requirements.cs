using System;
using System.IO;
using System.Diagnostics;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

internal static class Requirements {
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]
 static extern int GetCurrentPackageFullName(ref int length,StringBuilder name);
 public static bool IsPackaged(){
  try{int len=0;return GetCurrentPackageFullName(ref len,null)==122;}catch{return false;}
 }
 const string WebViewKey=@"Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
 static object Read(RegistryHive hive,RegistryView view,string path,string key){
  try{using(var root=RegistryKey.OpenBaseKey(hive,view))using(var sub=root.OpenSubKey(path))return sub==null?null:sub.GetValue(key);}catch{return null;}
 }
 public static string WebViewVersion(){
  foreach(var hive in new[]{RegistryHive.CurrentUser,RegistryHive.LocalMachine})
   foreach(var view in new[]{RegistryView.Registry32,RegistryView.Registry64}){
    string value=Read(hive,view,WebViewKey,"pv") as string;
    Version parsed;if(Version.TryParse(value,out parsed)&&parsed>new Version(0,0,0,0))return value;
   }
  return null;
 }
 public static string FindNode(){
  var dirs=new List<string>();
  string appDir=AppDomain.CurrentDomain.BaseDirectory;
  dirs.Add(Path.Combine(appDir,"runtime"));
  dirs.Add(appDir);
  dirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"nodejs"));
  dirs.AddRange((Environment.GetEnvironmentVariable("PATH")??"").Split(';'));
  foreach(string dir in dirs){
   try{
    string clean=dir.Trim().Trim('"');if(!Path.IsPathRooted(clean))continue;
    string file=Path.Combine(clean,"node.exe");if(!File.Exists(file))continue;
    var v=FileVersionInfo.GetVersionInfo(file);
    if((v.FileMajorPart>24||(v.FileMajorPart==24&&v.FileMinorPart>=18))&&IsX64(file))return file;
   }catch{}
  }
  return null;
 }
 static bool IsX64(string file){
  using(var f=File.OpenRead(file))using(var r=new BinaryReader(f)){
   if(r.ReadUInt16()!=0x5a4d)return false;f.Position=0x3c;int offset=r.ReadInt32();
   if(offset<0||offset>f.Length-6)return false;f.Position=offset;
   return r.ReadUInt32()==0x4550&&r.ReadUInt16()==0x8664;
  }
 }
 public static string[] Missing(){
  var issues=new List<string>();
  if(!Environment.Is64BitOperatingSystem)issues.Add("64-bit Windows is required.");
  int build;object buildValue=Read(RegistryHive.LocalMachine,RegistryView.Registry64,@"SOFTWARE\Microsoft\Windows NT\CurrentVersion","CurrentBuildNumber");
  if(!int.TryParse(Convert.ToString(buildValue),out build)||build<10240)issues.Add("Windows 10 or later is required for this Windows desktop build.");
  object release=Read(RegistryHive.LocalMachine,RegistryView.Registry64,@"SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full","Release");
  if(!(release is int)||(int)release<461808)issues.Add(".NET Framework 4.7.2 or later is required.");
  if(FindNode()==null)issues.Add("Install 64-bit Node.js 24.18 or later (24.x LTS recommended), then reopen setup.");
  if(WebViewVersion()==null)issues.Add("Install Microsoft Edge WebView2 Evergreen Runtime, then reopen setup.");
  return issues.ToArray();
 }
}
