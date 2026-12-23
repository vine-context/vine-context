### Updating with the installer keeps your contexts

On macOS and Linux, running `install.sh` again to update deleted the contexts and the identity on that machine, because the installer replaced the whole of `~/.local/share/vine-context`, where Vine also keeps its data. It now replaces only its own files there. It also installs beside the data of a Vine that npm installed, where it used to stop. Windows and npm installs were not affected.
