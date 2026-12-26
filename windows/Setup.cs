using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Diagnostics;
using System.Collections.Generic;
using System.Linq;
using System.Windows.Forms;
[assembly:AssemblyVersion(ReleaseInfo.AssemblyVersion)]
[assembly:AssemblyProduct("Pocket Node Setup")]
class Setup {
 static List<PackageItem> Verify(ZipArchive zip,out byte[] manifest){
  var entry=zip.GetEntry(ReleaseInfo.ManifestName);
  if(entry==null||entry.Length>65536)throw new IOException("Missing or invalid manifest.");
  using(var input=entry.Open())using(var output=new MemoryStream()){input.CopyTo(output);manifest=output.ToArray();}
  var items=InstallSupport.ReadManifest(new MemoryStream(manifest));
  if(zip.Entries.Count!=items.Count+1)throw new IOException("Unexpected package contents.");
  foreach(var item in items){
   entry=zip.GetEntry(item.Name);
   if(entry==null||entry.Length!=item.Size)throw new IOException("Missing or damaged: "+item.Name);
   using(var input=entry.Open())if(InstallSupport.Hash(input)!=item.Hash)throw new IOException("Integrity check failed: "+item.Name);
  }
  return items;
 }
 [STAThread] static void Main(string[] args){
  bool verify=args.Length==1&&args[0]=="--verify",published=false;
  try{
   Application.EnableVisualStyles();
   using(var resource=Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
   using(var zip=new ZipArchive(resource,ZipArchiveMode.Read)){
    byte[] manifest;var items=Verify(zip,out manifest);
    if(verify)return;
    using(var lease=MaintenanceLease.TryAcquire()){
     if(lease==null)throw new IOException("Exit Pocket Node or wait for the other maintenance task to finish.");
     InstallSupport.RequireStopped();
     var missing=Requirements.Missing();
     if(missing.Length>0)throw new IOException("System requirements not met:\n\n"+String.Join("\n",missing));
     string target=InstallSupport.Target;
     string startup=InstallSupport.StartupCommand();
     string warning=String.IsNullOrEmpty(startup)||InstallSupport.Equal(startup,InstallSupport.Quoted(InstallSupport.App)+" --background")?"":"\n\nAn older startup entry remains enabled. Change it from the new tray menu if desired.";
     if(MessageBox.Show("Install Pocket Node "+ReleaseInfo.Version+" for this user?\n\n"+target+"\n\nExisting app versions and shared data are kept. Back up your data first."+warning,"Pocket Node Setup",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
     InstallSupport.EnsureDirectory(InstallSupport.Home);
     InstallSupport.EnsureDirectory(InstallSupport.Maintenance);
     long size=items.Sum(x=>x.Size);
     if(InstallSupport.Exists(target)){
      string marker=InstallSupport.CheckedPath(target,ReleaseInfo.ManifestName);
      if(!File.Exists(marker)||new FileInfo(marker).Length!=manifest.Length||!File.ReadAllBytes(marker).SequenceEqual(manifest)||items.Any(x=>!InstallSupport.Matches(InstallSupport.CheckedPath(target,x.Name),x)))throw new IOException("Existing version differs from this package. It was not overwritten.");
     }else{
      if(new DriveInfo(Path.GetPathRoot(target)).AvailableFreeSpace<size+32L*1024*1024)throw new IOException("Insufficient free disk space.");
      string stage=Path.Combine(InstallSupport.Home,"install-"+Guid.NewGuid().ToString("N"));
      try{
       Directory.CreateDirectory(stage);
       foreach(var item in items){
        string dest=InstallSupport.SafePath(stage,item.Name);
        Directory.CreateDirectory(Path.GetDirectoryName(dest));
        using(var input=zip.GetEntry(item.Name).Open())using(var output=new FileStream(dest,FileMode.CreateNew,FileAccess.Write))input.CopyTo(output);
        if(!InstallSupport.Matches(dest,item))throw new IOException("Extraction check failed: "+item.Name);
       }
       File.WriteAllBytes(Path.Combine(stage,ReleaseInfo.ManifestName),manifest);
       Directory.Move(stage,target);
      }finally{if(Directory.Exists(stage))Directory.Delete(stage,true);}
     }
     published=true;
     string source=InstallSupport.CheckedPath(target,"PocketNode-Uninstall.exe");
     if(!InstallSupport.Exists(InstallSupport.Uninstaller))File.Copy(source,InstallSupport.Uninstaller,false);
     else if(!InstallSupport.SameFile(source,InstallSupport.Uninstaller))throw new IOException("Maintenance helper conflict. Existing files were preserved.");
     InstallSupport.CreateShortcuts();InstallSupport.Register(size);
    }
   }
   if(MessageBox.Show("Installation complete. Open Pocket Node?","Pocket Node",MessageBoxButtons.YesNo)==DialogResult.Yes)Process.Start(InstallSupport.App);
  }catch(Exception e){
   Environment.ExitCode=1;
   if(!verify)MessageBox.Show(e.Message+(published?"\n\nApplication files remain at "+InstallSupport.Target+". Run the same setup again after resolving the issue.":""),"Pocket Node Setup");
  }
 }
}
