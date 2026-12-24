"""Build the trainer's modular kit in a fresh Blender scene. Units are cm."""
import bpy, bmesh, json, random
from math import sin, cos, pi, tau
from pathlib import Path

bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete()
materials = {}
def material(name, color, metal=0, rough=.8):
    m = bpy.data.materials.new(name)
    m.diffuse_color = [((color >> i & 255)/255)**2.2 for i in (16,8,0)] + [1]
    m.metallic, m.roughness = metal, rough
    m.use_nodes = True
    shader = m.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = m.diffuse_color
    shader.inputs['Metallic'].default_value = metal
    shader.inputs['Roughness'].default_value = rough
    materials[name] = m
    return name

steel = material('plate',0x73757a,.84,.34)
edge = material('polished',0xdadaD4,.9,.21)
iron = material('gunmetal',0x323136,.72,.45)
gold = material('bronze',0xcd984e,.77,.33)
hide = material('leather',0x45291f)
black = material('shadow',0x100e10)
cloth = material('livery',0x942123)
oak = material('oak',0x65422a)
linen = material('linen',0xcbb998)

verts, faces, slots = [], [], []
def loft(rings, mat, smooth=True, sheet=False):
    n = len(rings[0])
    start = len(verts)
    for ring in rings:
        verts.extend(ring)
    for i in range(start,len(verts)-n,n):
        for j in range(n-int(sheet)):
            k = (j+1)%n
            faces.append((i+j,i+k,i+n+k,i+n+j))
            slots.append((mat[j%len(mat)] if isinstance(mat,list) else mat,smooth))
    if sheet: return
    for i in (start,len(verts)-n):
        faces.append(tuple(range(i,i+n)))
        slots.append((mat[0] if isinstance(mat,list) else mat,False))

def turn(mat, profile, depth=1, x=0, y=0, n=24, folds=0):
    rings=[]
    for z,r in profile:
        ring=[]
        for i in range(n):
            a=tau*i/n
            d=r*(1+folds*cos(12*a))
            ring.append((x+d*sin(a),y+depth*d*cos(a),z))
        rings.append(ring)
    loft(rings,mat)

def box(mat,x,y,z,w,d,h):
    loft([[(x+i*w/2,y+j*d/2,z+k*h/2) for i,j in ((1,1),(-1,1),(-1,-1),(1,-1))] for k in (-1,1)],mat,False)

def stud(x,y,z,r=.55):
    turn(gold,[(z-r,.3*r),(z,r),(z+r,.3*r)],1,x,y,8)

def finish(name):
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(verts,[],faces)
    names=list(dict.fromkeys(m for m,_ in slots))
    for m in names: mesh.materials.append(materials[m])
    for p,(m,s) in zip(mesh.polygons,slots):
        p.material_index=names.index(m)
        p.use_smooth=s
    bm=bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    # Box projection, accounting for the normalized length of IK segments.
    uv = mesh.uv_layers.new()
    stretch = 38 if name in ('sleeve','bracer','thigh','greave') else 1
    for face in mesh.polygons:
        normal = face.normal
        axis = max(range(3),key=lambda i:abs(normal[i])/(stretch if i==2 else 1))
        for loop in face.loop_indices:
            x,y,z = mesh.vertices[mesh.loops[loop].vertex_index].co
            uv.data[loop].uv = ((y if axis==0 else x)/48,(y if axis==2 else z*stretch)/48)
    obj=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(obj)
    verts.clear()
    faces.clear()
    slots.clear()

# Sallet, bevor and pierced visor
turn(steel,[(0,13),(2,13.4),(9,11),(19,11.6),(23,10.6),(27,7),(29,2),(29.3,.5)],1.12)
turn(gold,[(0,13.4),(1,13.6)],1.13)
turn(black,[(13,12),(17,12)],1.18)
turn(iron,[(4,11.8),(11,12.3),(14,12.4)],1.29)
turn(edge,[(13.6,12.5),(14.3,12.6)],1.29)
turn(steel,[(16,12.7),(17,13),(22,11.4),(23,10.9)],1.22)
turn(gold,[(16,12.8),(16.6,13.1)],1.23)
for s in (-1,1):
    stud(s*12.3,0,17,1.5)
    for j in range(1,6):
        a=j*.165
        box(black,s*12.25*sin(a),15.78*cos(a),10,.76,1.1,4)
        stud(s*12*sin(a),14.4*cos(a),19,.42)
for i in range(18):
    a=tau*i/18
    stud(11.6*sin(a),13*cos(a),20,.46)
box(gold,0,15.9,14,1.35,1,10)
finish('helm')

turn(cloth,[(62,26),(80,23),(98,16)],.76,n=72,folds=.046)
turn(gold,[(64,26),(65.4,25.9)],.77,n=72,folds=.046)
turn(steel,[(98,18),(110,18),(125,24),(134,25),(141,22),(147,14)],.75)
for i in range(4):
    z=89+5*i
    r=23-i*1.25
    turn(iron,[(z,r),(z+6,r-1.6)],.76)
    turn(edge,[(z,r+.2),(z+.8,r+.2)],.76)
turn(hide,[(94,23),(101,22)],.78)
box(gold,0,17.8,97,8,1.4,6)
box(hide,0,18.6,97,5,1,3)
turn(iron,[(140,19),(146,15),(149,11),(156,10)],.9)
turn(gold,[(141,19),(142,18.6)],.91)
for s in (-1,1):
    for i in range(3):
        z=128+i*5
        turn(steel,[(z,11),(z+5,11.6),(z+11,9),(z+15,3)],1.16,s*23)
        turn(gold,[(z,11.3),(z+1,11.5)],1.17,s*23)
        stud(s*23,13.2,z+2,.75)
    for j in range(6):
        stud(s*(4+j*2.6),18.9*cos((4+j*2.6)/25),120+j*2)
    box(cloth,s*15,13,85,8,2,19)
# Raised diamond crest
loft([[(x,y,z) for x,z in ((0,115),(8,127),(0,139),(-8,127))] for y in (16,19)],gold,False)
box(cloth,0,19.1,127,5,.6,10)
# Shoulder belt across the back
loft([[(x+u,y+v,z) for u,v in ((-3,-.7),(3,-.7),(3,.7),(-3,.7))]
      for x,y,z in ((-14,-10,100),(-8,-14,111),(2,-18.5,125),(9,-18,134),(17,-11,144))],hide,False)
finish('cuirass')

for name,r,t in [('sleeve',8,6),('bracer',6.8,4.6),('thigh',10,7.8),('greave',8,5)]:
    turn(iron, [(-.59,r*.66),(-.47,r),(.41,t),(.59,t*.7)])
    turn(steel if name!='sleeve' else cloth,[(-.36,r*1.08),(-.22,r*1.12),(.32,t*1.08),(.43,t*1.2)])
    for z,w in [(-.39,r*1.13),(.36,t*1.22)]:
        turn(gold,[(z,w),(z+.035,w)])
    for i in range(3):
        z=-.55+i*.079
        turn(steel,[(z,r*.98),(z+.055,r*1.15),(z+.08,r*1.14)])
    finish(name)
turn(hide,[(-6,3),(-4,5.7),(3,6),(6,3)],.86)
for z in (-4,-1.5,1,3.5):
    turn(steel,[(z,5.4),(z+.8,6.2),(z+2,5.8)],.9,n=12)
turn(iron,[(-5,2),(0,2.7),(3,1.6)],1,5,2)
finish('fist')
turn(hide,[(-5,6),(0,6.5),(4,5)],2)
for i in range(4):
    turn(iron,[(-2,6),(2,6),(5,3)],.75,0,9-i*4)
finish('boot')

# Kettle hat and riveted brigandine. Local +Y faces the opponent.
turn(iron,[(0,13),(8,11),(17,11)],1.09)
turn(black,[(11,11.3),(17,11.6)],1.14)
turn(steel,[(14,19),(15,19.3),(20,12),(25,11),(28,7),(29,1)],1.08)
turn(edge,[(14,19.2),(14.7,19.6)],1.08)
turn(hide,[(19,13.6),(21,12.3)],1.09)
box(steel,0,13,12,2.6,1.6,10)
for i in range(16):
    a=tau*i/16
    stud(13*sin(a),14*cos(a),20)
finish('footman_helm')
turn(cloth,[(66,26),(82,23),(105,17),(129,24),(140,23),(148,11)],.73,n=72,folds=.034)
turn(linen,[(68,26),(70,25.7)],.74,n=72,folds=.034)
turn(hide,[(88,23),(107,19),(128,25),(138,25),(145,18)],.77)
for z,r in [(92,22.6),(103,20.3),(114,21.3),(125,24.5),(136,25.3)]:
    turn(iron,[(z,r),(z+1,r+.15)],.78)
    for i in range(18):
        a=tau*i/18
        stud(r*sin(a),.78*r*cos(a),z,.67)
for s in (-1,1):
    turn(steel,[(133,10),(137,10.8),(144,8),(147,3)],1.15,s*23)
    turn(edge,[(133,10.3),(134,10.6)],1.16,s*23)
    box(hide,s*14,14,92,8,5,13)
    stud(s*14,17,94,1)
turn(iron,[(96,22.5),(102,21)],.81)
box(gold,0,17.8,99,8,1,6)
turn(cloth,[(140,22),(146,16),(153,11)],.85,n=48,folds=.04)
finish('footman_cuirass')

# Vanguard in a fluted great helm, padded mantle and split surcoat.
turn(iron,[(0,12),(6,12.4),(23,12),(27,10),(28,1)],1.16,n=12)
turn(steel,[(1,12.3),(5,13),(14,12.8)],1.16,n=12)
turn(black,[(14,12.6),(17,12.6)],1.17,n=12)
turn(steel,[(17,12.9),(24,12.4),(26,11.7)],1.17,n=12)
for z,r in [(1,12.7),(17,13.1),(25,12.4)]:
    turn(gold,[(z,r),(z+1,r)],1.18,n=12)
box(gold,0,15,13,2.5,1.1,25)
for s in (-1,1):
    for i in range(4):
        x=s*(3+1.8*i)
        box(black,x,15-.32*abs(x),8,.85,1.6,5)
        stud(x,14.9-.32*abs(x),21)
finish('vanguard_helm')
turn(iron,[(74,24),(105,18),(132,24),(144,18),(155,9)],.73,n=48,folds=.025)
turn(cloth,[(72,25),(99,20),(107,19),(130,25),(142,22)],.76,n=72,folds=.042)
for s in (-1,1):
    for side in (-1,1):
        loft([[(s*x,side*y+d,z) for x,y in ((1,r),(15,r-3),(15,r-2),(1,r+1))]
              for r,z,d in [(21,54,0),(19,75,0),(15,99,0)]],cloth,False)
    turn(hide,[(131,8),(139,10),(144,7)],1.18,s*22)
turn(hide,[(95,21.5),(102,21)],.81)
box(gold,0,17.7,98,7,1,6)
for side in (-1,1):
    loft([[(x+u,side*(y+d),z) for u,d in ((-3,0),(3,0),(3,1),(-3,1))]
          for x,y,z in [(-15,12,99),(-7,16,112),(3,20,127),(17,14,143)]],hide,False)
    stud(2,side*21.5,126,2)
for z,r in [(133,31),(137,29),(141,25),(145,21),(149,16)]:
    turn(cloth,[(z,r),(z+3,r+.5),(z+8,r-6)],.71,n=72,folds=.032)
finish('vanguard_cuirass')

# Weapon origins sit inside the leading hand.
data=json.loads(Path('src/data/weapons.json').read_text())['weapons']
for name,w in data.items():
    h=w['slash']['range']-48 if w.get('slash') else 26
    tail=-26 if w['twoHanded'] else -9
    turn(hide,[(tail,1.8),(6,1.65)],.87)
    for i in range(tail,6,2):
        turn(iron,[(i,1.87),(i+.45,1.87)],.9)
    turn(gold,[(tail-4,1),(tail-2,3),(tail,2.7),(tail+1,1.9)])
    if name.endswith('hammer'):
        pole=name=='polehammer'
        sledge=name=='sledgehammer'
        z=h-(32 if pole else 9)
        turn(oak,[(5,2),(z,2.35)])
        turn(iron,[(z-24,2.6),(z+7,3),(h,.16 if pole else 2.7)])
        for at in (6,z-24,z-18,z+5):
            turn(gold,[(at,2.85),(at+1.5,2.9)])
        box(iron,0,0,z,19,9,12)
        for side in (-1,1):
            profile=[(8,4),(12,5.5),(14,5)] if sledge or side==1 else [(8,4),(17,2),(24,.15)]
            loft([[(side*x,y*r,z+t*r-(x-8)*.4) for y,t in ((1,1),(-1,1),(-1,-1),(1,-1))]
                  for x,r in profile],steel,False)
        stud(0,4.5,z,1.7)
    elif 'axe' in name or 'mace' in name:
        turn(oak,[(5,1.95),(h-30,1.6),(h-4,2.2)])
        turn(iron,[(h-35,2),(h-3,3),(h,1)])
        for z in (5,10,h-36,h-31,h-5):
            turn(gold,[(z,2.65),(z+1.6,2.65)])
        if 'axe' in name:
            k=1.22 if name.startswith('exec') else 1
            def section(x,d,b,t):
                return [(x*k,y*d,h+z*k) for y,z in ((1,b),(-1,b),(-1,t),(1,t))]
            loft([section(-6,1,-19,-10),section(2,2,-21,-9),section(11,1.2,-23,-8),
                  section(19,.85,-32,-3)],steel,False)
            loft([section(19,.85,-32,-3),section(22,.08,-35,0)],edge,False)
            for z in (-17,-12): stud(5,1.9,h+z*k,.8)
        else:
            r=12 if name.startswith('heavy') else 8
            for i in range(8):
                a=i*pi/4
                loft([[(d*cos(a)-y*sin(a),d*sin(a)+y*cos(a),h+z)
                       for y in (-t,t)] + [(d*cos(a)-y*sin(a),d*sin(a)+y*cos(a),h+top)
                       for y in (t,-t)] for d,t,z,top in ((2,1,-26,-2),(r-1,.75,-16,-6),(r,.2,-14,-7))],steel,False)
    else:
        knife=name=='throwing_knife'
        wide=1.55 if knife else 3.6 if name=='messer' else 3.5 if name=='greatsword' else 2.65
        span=3 if knife else 9 if name=='short_sword' else 19 if name=='greatsword' else 14
        loft([[(x*span,y,6+z+abs(x)**2*2) for y,z in ((-1,-1),(1,-1),(1,1),(-1,1))]
              for x in (-1,-.9,-.6,0,.6,.9,1)],gold,False)
        turn(iron,[(4,2.3),(6,3.4),(9,2.3)],.8)
        cross=[(-1,0),(-.73,.64),(-.19,.85),(0,.58),(.19,.85),(.73,.64),(1,0)]
        cross+= [(x,-y) for x,y in reversed(cross[1:-1])]
        loft([[(x*wide*r+(3*u*u if name=='messer' else 0),y*r,7+(h-7)*u) for x,y in cross]
              for u,r in ((0,1),(.64,1.06 if name=='messer' else .87),(.9,.69),(1,.012))],
             [edge,steel,iron,iron,steel,edge],False)
    finish(name)

# Shields. The hand is at the origin and local +Y faces the opponent.
def shield(name, outline, dome, band):
    def ring(k,y):
        return [(x*k,y,z*k) for x,z in outline]
    loft([ring(.2,-1.2),ring(.9,-1.2),ring(1,0),ring(1,1.6)],oak,False)
    loft([ring(1.02,.2),ring(1.03,2),ring(.99,2.8),ring(.93,2.6)],steel,False)
    loft([ring(.94,2)]+[ring(k,2+dome*(1-k*k)) for k in (.94,.75,.5,.25,.04)],cloth)
    for k in (.965,):
        for i in range(0,len(outline),max(1,len(outline)//14)):
            stud(outline[i][0]*k,2.9,outline[i][1]*k,.8)
    band()
    turn(iron,[(-5,1.7),(5,1.7)],1,0,-5,10)
    for z in (-7,7): box(hide,0,-3,z,9,5,3)
    finish(name)

def boss(r,y):
    loft([[(r*k*sin(tau*i/20),y+d,r*k*cos(tau*i/20)) for i in range(20)] for k,d in ((1.25,-1.5),(1.2,.4),(1,.6),(.85,3),(.45,4.6),(.05,5))],edge)

shield('light_shield',[(23*sin(tau*i/28),23*cos(tau*i/28)) for i in range(28)],3,lambda: boss(7,4.6))
def heater(w,top,low,n=12):
    # Straight across the top, then two curved sides meeting in a point.
    side=[(w*cos(u*pi/2)**.62,top-(top+low)*u) for u in [i/n for i in range(n)]]
    return [(-x,z) for x,z in reversed(side)][:-1]+[(-w,top),(-w/2,top+1.5),(0,top+2),(w/2,top+1.5)]+side+[(0,-low)]
def cross():
    box(gold,0,8.2,7,5,2,38)
    box(gold,0,7.6,14,34,2,5)
shield('medium_shield',heater(26,29,37),6,cross)
def ribs():
    box(gold,0,9.3,3,4,2,86)
    for z in (30,2): box(iron,0,8.2,z,44,1.6,4)
    boss(8,9)
shield('heavy_shield',heater(33,48,60),7,ribs)

# One radial section of the lists and a roofed spectator gallery.
random.seed(7)
for x in range(-200,201,100):
    box(oak,x,0,65,15,17,130)
    box(iron,x,0,118,16,18,7)
for z in (45,106):
    box(oak,0,0,z,502,12,17)
for i in range(10):
    x=i*50-225
    mat=linen if i%2 else cloth
    loft([[(x+u,y,z+3*cos(u*.12)) for u in range(-25,26,5)]
          for y,z in ((-8,96),(-7,117),(8,117),(11,91),(14,64))],mat,sheet=True)
finish('rail')
for k in range(5):
    box(oak,0,-70*k,45+k*42,500,70,20)
    box(hide,0,-70*k,24+k*42,500,10,40)
for x in (-235,235):
    for y in (0,-320):
        box(oak,x,y,206,20,20,412)
        box(gold,x,y,345,25,25,10)
for z in (275,355,405):
    box(hide,0,-320,z,500,14,14)
for i in range(10):
    x=i*50-225
    mat=linen if i%2 else cloth
    loft([[(x+u,y,z+5*cos(u*.12)) for u in range(-25,26,5)]
          for y,z in ((-370,383),(-365,412),(-160,526),(55,412),(60,365))],mat,sheet=True)
    box(mat,x,58,393,50,6,53)
box(oak,0,-160,524,510,12,13)
finish('gallery')
turn(oak,[(0,6),(596,4)],n=10)
stud(0,0,600,10)
for j in range(12):
    x=j*16
    y=17*sin(j*.75)
    loft([[(u,v,z) for u,v in ((x,y),(x+16,17*sin((j+1)*.75)),(x+16,17*sin((j+1)*.75)+2),(x,y+2))]
          for z in (485+min(j,12-j)*5,579-j*2)],gold if j==2 else cloth,False)
finish('standard')

for x in (-130,130):
    for y in (-130,130):
        box(oak,x,y,368,30,30,736)
for z in (170,340,510,710):
    for i in (-1,1):
        box(hide,0,i*138,z,312,23,25)
        box(hide,i*138,0,z,23,312,25)
for i in range(15):
    for side in (-1,1):
        box(oak,(i-7)*20,side*144,536,19,11,128)
        box(oak,side*144,(i-7)*20,536,11,19,128)
loft([[(x*r,y*r,z) for x,y in ((1,1),(-1,1),(-1,-1),(1,-1))]
      for r,z in ((205,726),(140,770),(5,975))],iron,False)
finish('tower')

pine=material('pine',0x384739)
turn(oak,[(0,25),(740,5)],n=8)
for i in range(9):
    r=185-i*17
    z=160+i*70
    loft([[(sin(a)*d,cos(a)*d,h+random.uniform(-18,18)) for a in [j*tau/22 for j in range(22)]]
          for d,h in ((r*.56,z+18),(r,z),(r*.36,z+120),(4,z+218))],pine,False)
finish('fir')

bpy.ops.export_scene.gltf(filepath=str(Path('yard.glb').resolve()),export_format='GLB')
