using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Windows.Forms;
[assembly:AssemblyVersion("0.16.0.0")]
[assembly:AssemblyProduct("Pocket Node Setup")]
class Setup {
 [STAThread] static void Main(string[] args){
  bool verify=args.Length==1 && args[0]=="--verify";
  try{
   var home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"PocketNode");
   var target=Path.Combine(home,"app-0.16.0");
   using(var resource=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
   using(var zip=new ZipArchive(resource,ZipArchiveMode.Read)){
    foreach(string item in new[]{"PocketNode.exe","Microsoft.Web.WebView2.Core.dll","Microsoft.Web.WebView2.WinForms.dll","WebView2Loader.dll","desktop.mjs","auth.mjs","google.mjs","channels.mjs","providers.mjs","auth.css","mail.js","login.html","sdk.js","monitor.mjs","hosting-project.mjs","hosting-tls.mjs","dashboard-port.mjs","hosting.css","qr/index.js","example-api/server.js","index.html"}){
     if(zip.GetEntry(item)==null)throw new IOException("Incomplete package: "+item);
    }
    if(verify){foreach(var entry in zip.Entries)using(var input=entry.Open())input.CopyTo(Stream.Null);return;}
    if(Directory.Exists(target))throw new IOException("Already installed or folder exists: "+target);
    if(MessageBox.Show("Install Pocket Node 0.16.0 for this user and create a desktop shortcut?\n\n"+target+"\n\nRequires Node.js 24.18 or newer and WebView2 Runtime. Uses a separate database folder from the development copy.","Pocket Node Setup",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
    Directory.CreateDirectory(home);
    string stage=Path.Combine(home,Guid.NewGuid().ToString("N"));
    zip.ExtractToDirectory(stage);
    Directory.Move(stage,target);
   }
   string app=Path.Combine(target,"PocketNode.exe");
   string link=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"Pocket Node 0.16.0.lnk");
   if(!File.Exists(link)){
    dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
    dynamic shortcut=shell.CreateShortcut(link);
    shortcut.TargetPath=app;shortcut.WorkingDirectory=target;shortcut.Save();
   }
   if(MessageBox.Show("Installation complete. Open Pocket Node?","Pocket Node",MessageBoxButtons.YesNo)==DialogResult.Yes)Process.Start(app);
  }catch(Exception e){
   Environment.ExitCode=1;
   if(!verify)MessageBox.Show(e.Message,"Pocket Node Setup");
  }
 }
}
