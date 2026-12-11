#!/usr/bin/env python3
"""Apply the source release's presentation to a converter-generated Xcode project."""
from pathlib import Path
import argparse
import json
import plistlib
import re
import shutil
import xml.etree.ElementTree as ET

def configure(project: Path) -> None:
    source_root=Path(__file__).resolve().parent.parent
    display_name='Space Trimmer'
    converter_app_name=project.stem
    version=(source_root/'VERSION').read_text().strip()
    if not re.fullmatch(r'\d+\.\d+\.\d+',version):
        raise ValueError('VERSION must contain a three-part release number.')
    build=str(int(version.split('.')[0])*10000+int(version.split('.')[1])*100+int(version.split('.')[2]))
    pbx=project/'project.pbxproj'
    source=pbx.read_text()
    source=re.sub(r'MARKETING_VERSION = [^;]+;',f'MARKETING_VERSION = {version};',source)
    source=re.sub(r'CURRENT_PROJECT_VERSION = [^;]+;',f'CURRENT_PROJECT_VERSION = {build};',source)
    source=re.sub(r'INFOPLIST_KEY_CFBundleDisplayName = [^;]+;',
                  f'INFOPLIST_KEY_CFBundleDisplayName = "{display_name}";',source)
    def configure_bundle_name(match):
        settings=match.group(0)
        display_key=re.search(r'^([ \t]*)INFOPLIST_KEY_CFBundleDisplayName = [^;]+;',
                              settings,re.MULTILINE)
        if display_key is None:
            return settings
        name_key=f'{display_key.group(1)}INFOPLIST_KEY_CFBundleName = "{display_name}";'
        if re.search(r'^[ \t]*INFOPLIST_KEY_CFBundleName = [^;]+;',settings,re.MULTILINE):
            return re.sub(r'^[ \t]*INFOPLIST_KEY_CFBundleName = [^;]+;',
                          name_key,settings,flags=re.MULTILINE)
        return settings[:display_key.end()]+'\n'+name_key+settings[display_key.end():]
    # Generated Info.plists derive CFBundleName from build settings. Limit the
    # override to host/extension configs, which have a display-name setting.
    source=re.sub(r'buildSettings = \{.*?\n[ \t]*\};',configure_bundle_name,
                  source,flags=re.DOTALL)
    pbx.write_text(source)
    for path in project.parent.rglob('Main.storyboard'):
        tree=ET.parse(path)
        changed=False
        # Converter menu labels contain the project name as display text. Keep
        # their IDs/actions and the product filename, but use the public name.
        for element in tree.iter():
            if element.tag not in {'menu','menuItem'}:
                continue
            title=element.get('title')
            if title and converter_app_name in title:
                element.set('title',title.replace(converter_app_name,display_name))
                changed=True
        for window in tree.findall('.//window'):
            rect=window.find("rect[@key='contentRect']")
            if rect is None:
                continue
            old_width,old_height=rect.get('width'),rect.get('height')
            window.set('title',display_name)
            rect.set('width','560');rect.set('height','640')
            for frame in tree.findall(".//rect[@key='frame']"):
                if frame.get('width')==old_width and frame.get('height')==old_height:
                    frame.set('width','560');frame.set('height','640')
            changed=True
        if changed:
            tree.write(path,encoding='UTF-8',xml_declaration=True)
    for path in project.parent.glob('*/Info.plist'):
        if path.parent.name.endswith(('Tests','UITests')):
            continue
        values=plistlib.loads(path.read_bytes())
        values['CFBundleDisplayName']=display_name
        values['CFBundleName']=display_name
        path.write_bytes(plistlib.dumps(values,sort_keys=False))
    for catalog in project.parent.rglob('AppIcon.appiconset/Contents.json'):
        for image in json.loads(catalog.read_text()).get('images',[]):
            if not image.get('filename') or image.get('idiom')!='mac':
                continue
            pixels=int(image['size'].split('x')[0])*int(image['scale'].rstrip('x'))
            source=source_root/('packaging/macos/icon-1024.png' if pixels==1024 else f'extension/icons/icon-{pixels}.png')
            if source.is_file():
                shutil.copy2(source,catalog.parent/image['filename'])
    for path in project.parent.glob('*/Resources/Icon.png'):
        shutil.copy2(source_root/'extension/icons/icon-512.png',path)
    print(f'Configured Space Trimmer {version}, build {build}; bundle identities preserved.')

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project',type=Path)
    configure(parser.parse_args().project)
