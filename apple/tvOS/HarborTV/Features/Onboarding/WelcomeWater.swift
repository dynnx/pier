import Metal
import MetalKit
import SwiftUI

/// The clock of the welcome page: warms the word up, changes it, and says when the water moves. The steps of the computers' engine.ts.
@MainActor @Observable
final class WelcomeLight {
    /// The still picture stands at the sixth second, like the approved one.
    static let stillAt = 6.0
    private static let litAt = 3.0

    let still: Bool
    /// How far the word is lit.
    private(set) var lit = 0.0
    /// The boat rides up and down with the water, in parts of the page's height.
    private(set) var bob = 0.0
    @ObservationIgnored private(set) var t: Double
    @ObservationIgnored private let warmsUp: Bool
    @ObservationIgnored private var word = 1.0
    @ObservationIgnored private var change: (() -> Void)?
    @ObservationIgnored private var dim = 1.0
    @ObservationIgnored private var dimTo = 1.0
    @ObservationIgnored private var dimFor = 0.3
    @ObservationIgnored private var link: CADisplayLink?
    @ObservationIgnored private var last: CFTimeInterval = 0
    /// Something a still picture shows is new.
    @ObservationIgnored var redraw: (() -> Void)?

    /// `quick`: seen before, so the word is lit from the start.
    init(time: WelcomeTime, still: Bool, quick: Bool) {
        self.still = still
        warmsUp = time == .night
        t = still ? Self.stillAt : quick ? Self.litAt : 0
        lit = shown
    }

    private static func ease(_ from: Double, _ to: Double, _ x: Double) -> Double {
        let p = min(1, max(0, (x - from) / (to - from)))
        return p * p * (3 - 2 * p)
    }
    private static func toward(_ from: Double, _ to: Double, _ by: Double) -> Double { from < to ? min(to, from + by) : max(to, from - by) }
    private var shown: Double { (warmsUp ? Self.ease(0.7, Self.litAt, t) : 1) * Self.ease(0, 1, word) * Self.ease(0, 1, dim) }

    func start() {
        guard link == nil else { return }
        last = 0
        let link = CADisplayLink(target: Beat(self), selector: #selector(Beat.tick(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        self.link = link
    }
    func stop() { link?.invalidate(); link = nil }

    /// The word goes out, `change` runs in the dark, and the new one comes on.
    func say(_ change: @escaping () -> Void) {
        self.change = change
        start()
    }
    /// 0 puts the word out, 1 lights it again.
    func light(_ to: Double, over seconds: Double) {
        (dimTo, dimFor) = (to, seconds)
        start()
    }

    fileprivate func step(_ now: CFTimeInterval) {
        let s = still ? 1 : last == 0 ? 0 : min(0.1, max(0, now - last))
        last = now
        if !still { t += s }
        if let change {
            word = Self.toward(word, 0, s / 0.14)
            if word == 0 { self.change = nil; change() }
        } else { word = Self.toward(word, 1, s / 0.32) }
        dim = Self.toward(dim, dimTo, s / dimFor)
        let now = shown
        if now != lit { lit = now }
        if still {
            redraw?()
            if change == nil, word == 1, dim == dimTo { stop() }
        } else { bob = 0.03 * sin(t * 0.7) / 17 }
    }

    /// A display link holds on to its target.
    private final class Beat: NSObject {
        weak var light: WelcomeLight?
        init(_ light: WelcomeLight) { self.light = light }
        @MainActor @objc func tick(_ link: CADisplayLink) { light.map { $0.step(link.timestamp) } ?? link.invalidate() }
    }
}

/// The word as a picture, measured once for a letter size of 1.
struct WelcomeWord: Equatable {
    let code: String, text: String
    /// All in letter sizes: the ink's width and where it begins.
    let wide: CGFloat, start: CGFloat

    init(_ code: String) {
        self.code = code
        text = Welcome.hello(code)
        let ink = CTLineGetBoundsWithOptions(Self.line(text, code, 200, .white), .useGlyphPathBounds)
        wide = max(ink.width, 1) / 200
        start = ink.minX / 200
    }

    static func attributes(_ code: String, size: CGFloat, weight: UIFont.Weight = .medium) -> [NSAttributedString.Key: Any] {
        [.font: UIFont.systemFont(ofSize: size, weight: weight), .kern: Welcome.hasOwnFont(code) ? -0.04 * size : 0]
    }
    static func width(_ text: String, _ code: String) -> CGFloat {
        CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes(code, size: 100))), nil, nil, nil)) / 100
    }
    private static func line(_ text: String, _ code: String, _ size: CGFloat, _ color: UIColor) -> CTLine {
        var all = attributes(code, size: size)
        all[.foregroundColor] = color
        return CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: all))
    }

    /// Room around the ink, in letter sizes: above the baseline, below it, and at the sides for the light.
    static let above: CGFloat = 1.7, below: CGFloat = 0.95, side: CGFloat = 0.6

    func picture(_ size: CGFloat, color: UIColor, glows: Bool) -> UIImage {
        let box = CGSize(width: (wide + Self.side * 2) * size, height: (Self.above + Self.below) * size)
        let format = UIGraphicsImageRendererFormat()
        format.scale = UIScreen.main.scale
        return UIGraphicsImageRenderer(size: box, format: format).image { page in
            let c = page.cgContext
            c.textMatrix = .identity
            c.translateBy(x: 0, y: box.height)
            c.scaleBy(x: 1, y: -1)
            let line = Self.line(text, code, size, color)
            func put() { c.textPosition = CGPoint(x: (Self.side - start) * size, y: Self.below * size); CTLineDraw(line, c) }
            if glows {
                let light = UIColor(red: 1, green: 206 / 255, blue: 152 / 255, alpha: 1)
                c.setShadow(offset: .zero, blur: 0.42 * size, color: light.withAlphaComponent(0.42).cgColor); put()
                c.setShadow(offset: .zero, blur: 0.1 * size, color: light.withAlphaComponent(0.34).cgColor); put()
                c.setShadow(offset: .zero, blur: 0, color: nil)
            }
            put()
        }
    }

    /// The pictures the water mirrors: the word on black, and its light, near in red and wide in green.
    static let paper = (w: 2048, h: 1024, base: 0.62)
    var paperSize: CGFloat { min(300, 1075 / wide) }

    func papers(mirrored: Bool) -> (word: CGImage, light: CGImage)? {
        func draw(_ scale: CGFloat, _ paint: (CGContext, (UIColor) -> Void) -> Void) -> CGImage? {
            let w = Int(CGFloat(Self.paper.w) * scale), h = Int(CGFloat(Self.paper.h) * scale)
            guard let c = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            c.setFillColor(UIColor.black.cgColor)
            c.fill(CGRect(x: 0, y: 0, width: w, height: h))
            if mirrored { c.translateBy(x: CGFloat(w), y: 0); c.scaleBy(x: -1, y: 1) }
            let size = paperSize * scale
            paint(c) { color in
                c.textPosition = CGPoint(x: CGFloat(w) / 2 - (start + wide / 2) * size, y: CGFloat(h) * (1 - Self.paper.base))
                CTLineDraw(Self.line(text, code, size, color), c)
            }
            return c.makeImage()
        }
        guard let word = draw(1, { _, put in put(.white) }), let light = draw(0.25, { c, put in
            c.setBlendMode(.plusLighter)
            for (color, blur) in [(UIColor(red: 1, green: 0, blue: 0, alpha: 1), 11.5), (UIColor(red: 0, green: 1, blue: 0, alpha: 1), 47.5)] {
                // Only the shadow lands on the paper: the word itself stands far beside it.
                c.saveGState()
                c.setShadow(offset: CGSize(width: mirrored ? -4000 : 4000, height: 0), blur: blur, color: color.cgColor)
                c.translateBy(x: -4000, y: 0)
                put(.white)
                c.restoreGState()
            }
        }) else { return nil }
        return (word, light)
    }
}

/// The moving water over the baked picture. Without a graphics chip that can, the picture stays.
struct WelcomeWater: UIViewRepresentable {
    let time: WelcomeTime
    let light: WelcomeLight
    let word: WelcomeWord
    let layout: Welcome.Night
    let mirrored: Bool
    @Binding var isLive: Bool

    func makeCoordinator() -> WelcomeWaterDrawing { WelcomeWaterDrawing(time: time, light: light) { isLive = $0 } }

    func makeUIView(context: Context) -> MTKView {
        let view = MTKView(frame: .zero, device: context.coordinator.device)
        view.isUserInteractionEnabled = false
        view.autoResizeDrawable = false
        view.colorPixelFormat = .bgra8Unorm
        view.preferredFramesPerSecond = 30
        view.isPaused = light.still
        view.enableSetNeedsDisplay = light.still
        view.delegate = context.coordinator
        context.coordinator.attach(view)
        return view
    }

    func updateUIView(_ view: MTKView, context: Context) { context.coordinator.set(word, layout, mirrored: mirrored) }
    static func dismantleUIView(_ view: MTKView, coordinator: WelcomeWaterDrawing) { view.isPaused = true; view.delegate = nil }
}

@MainActor
final class WelcomeWaterDrawing: NSObject, MTKViewDelegate {
    /// As in the shader.
    private struct Values {
        var b = SIMD4<Float>(1000, 0, 1, 1)
        var r = SIMD2<Float>(1, 1)
        var t: Float = 0, k: Float = 0, hy: Float = 0.075, wx: Float = 0, n: Float = 0, v: Float = 1
    }

    let device = MTLCreateSystemDefaultDevice()
    private let time: WelcomeTime, light: WelcomeLight
    private let live: (Bool) -> Void
    private var queue: MTLCommandQueue?
    private var pipeline: MTLRenderPipelineState?
    private var textures: [MTLTexture] = []
    private var values = Values()
    private weak var view: MTKView?
    private var key = ""
    /// Smaller pictures while the chip can't keep up, then none that move.
    private static let sizes: [CGFloat] = [1, 0.75, 0.55, 0.4]
    private var level = 0, spent = 0.0, pictures = 0

    init(time: WelcomeTime, light: WelcomeLight, live: @escaping (Bool) -> Void) { self.time = time; self.light = light; self.live = live }

    func attach(_ view: MTKView) {
        self.view = view
        light.redraw = { [weak view] in view?.setNeedsDisplay() }
        guard let device else { return }
        queue = device.makeCommandQueue()
        resize()
        let source = WelcomeShaders.source, name = time == .night ? "night" : "day"
        let samples = light.still ? 24 : time == .night ? 4 : 2
        // Compiled beside everything else: it can take a moment.
        Task {
            guard let library = try? await device.makeLibrary(source: source, options: nil) else { return }
            let constants = MTLFunctionConstantValues()
            var count = Int32(samples)
            constants.setConstantValue(&count, type: .int, index: 0)
            let look = MTLRenderPipelineDescriptor()
            look.vertexFunction = library.makeFunction(name: "page")
            look.fragmentFunction = try? await library.makeFunction(name: name, constantValues: constants)
            look.colorAttachments[0].pixelFormat = .bgra8Unorm
            pipeline = try? await device.makeRenderPipelineState(descriptor: look)
            guard pipeline != nil else { return }
            live(true)
            view.setNeedsDisplay()
        }
    }

    func set(_ word: WelcomeWord, _ layout: Welcome.Night, mirrored: Bool) {
        let now = "\(word.code)|\(mirrored)|\(layout.font)|\(layout.unit)"
        guard now != key, let device else { return }
        key = now
        if time == .night {
            guard let papers = word.papers(mirrored: mirrored) else { return }
            let loader = MTKTextureLoader(device: device)
            let made = [papers.word, papers.light].compactMap {
                try? loader.newTexture(cgImage: $0, options: [.SRGB: false, .generateMipmaps: true, .allocateMipmaps: true, .textureUsage: MTLTextureUsage.shaderRead.rawValue])
            }
            guard made.count == 2 else { return }
            textures = made
            // One pixel of the paper in units of the water, at the pier.
            let px = Float(layout.font / word.paperSize / layout.unit), wide = Float(word.wide * layout.font / layout.unit)
            let base = 1.62 + 0.24 * Float(layout.font / layout.unit), w = Float(WelcomeWord.paper.w) * px, h = Float(WelcomeWord.paper.h) * px
            values.b = SIMD4(-(wide / 2 + 1.7), base + (Float(WelcomeWord.paper.base) - 0.5) * h, w, h)
            values.wx = wide + 1.7
        }
        view?.setNeedsDisplay()
    }

    private func resize() {
        let size = light.still ? CGSize(width: 1920, height: 1080) : CGSize(width: 1280 * Self.sizes[level], height: 720 * Self.sizes[level])
        view?.drawableSize = size
        values.r = SIMD2(Float(size.width), Float(size.height))
    }

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
        guard let pipeline, time == .day || textures.count == 2, let pass = view.currentRenderPassDescriptor, let drawable = view.currentDrawable,
              let commands = queue?.makeCommandBuffer(), let encoder = commands.makeRenderCommandEncoder(descriptor: pass) else { return }
        values.t = Float(light.t)
        values.k = Float(light.lit)
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentBytes(&values, length: MemoryLayout<Values>.stride, index: 0)
        for (index, texture) in textures.enumerated() { encoder.setFragmentTexture(texture, index: index) }
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        commands.present(drawable)
        if !light.still {
            commands.addCompletedHandler { [weak self] done in
                let took = done.gpuEndTime - done.gpuStartTime
                Task { @MainActor in self?.pace(took) }
            }
        }
        commands.commit()
    }

    private func pace(_ took: Double) {
        guard let view, !view.isPaused else { return }
        spent += took
        pictures += 1
        guard pictures == 45 else { return }
        let each = spent / Double(pictures)
        (spent, pictures) = (0, 0)
        // Half of a picture's time at most: the rest of the page needs the chip too.
        guard each > 0.017 else { return }
        if level + 1 < Self.sizes.count { level += 1; resize() } else { view.isPaused = true }
    }
}

/// The water of the computers' shaders.ts, in Metal. `f` runs from the bottom, as it does there.
enum WelcomeShaders {
    static let source = """
    #include <metal_stdlib>
    using namespace metal;
    constant int samples [[function_constant(0)]];
    struct U { float4 B; float2 R; float T, K, HY, WX, N, V; };
    constexpr sampler tex(filter::linear, mip_filter::linear, address::clamp_to_edge);
    vertex float4 page(uint id [[vertex_id]]) { float2 p = float2(id & 1, id >> 1) * 4. - 1.; return float4(p, 0, 1); }
    static float h(float2 p){p=fract(p*float2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
    static float3 nd(float2 p){float2 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.),d=30.*f*f*(f*(f-2.)+1.);
     float a=h(i),b=h(i+float2(1,0)),c=h(i+float2(0,1)),e=h(i+1.),k=a-b-c+e;
     return float3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,d*float2(b-a+k*u.y,c-a+k*u.x));}
    static float n(float2 p){float2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
     return mix(mix(h(i),h(i+float2(1,0)),f.x),mix(h(i+float2(0,1)),h(i+1.),f.x),f.y);}

    // Night: sky, far hills and water, with the word's light in the air and on the water.
    constant float D=40.,EYE=1.35,DECK=1.62,FL=1.7;
    constant float3 LIT=float3(1.,.80,.55);
    static float3 sky(float3 d){float y=max(d.y,0.f);
     float3 c=mix(float3(.030,.078,.150),float3(.0055,.0215,.0600),smoothstep(0.,.20,y));c=mix(c,float3(.0010,.0034,.0120),smoothstep(.10,.50,y));
     c=mix(c,float3(.42,.125,.070),.62*exp(-y*15.)*(.30+.70*(1.-smoothstep(-.75,.25,d.x))));c+=float3(.05,.012,.040)*exp(-y*7.)*(1.-smoothstep(-.8,.5,d.x));
     if(d.y<.045){float a=.016+.017*n(float2(d.x*3.1+9.,2.))+.004*n(float2(d.x*17.,5.)),b=.004+.017*n(float2(d.x*4.7+2.,7.));
     c=mix(c,float3(.022,.030,.066),(1.-smoothstep(a-.0008,a+.0008,d.y))*.8);c=mix(c,float3(.0055,.0115,.0260),(1.-smoothstep(b-.0008,b+.0008,d.y))*.9);}
     return c;}
    static float2 spot(float2 p,constant U&u){return (p-float2(0.,u.B.y))/u.B.zw+.5;}
    static float2 up(float2 t){return float2(t.x,1.-t.y);}
    static float fade(float2 t){float2 e=smoothstep(float2(0),float2(.12),t)*smoothstep(float2(0),float2(.12),1.-t);return e.x*e.y;}
    static float3 glow(float2 p,constant U&u,texture2d<float> Y){float2 t=spot(p,u),x=Y.sample(tex,up(t),level(0.)).rg*fade(t);return LIT*(x.x*.055+x.y*.20)*u.K*smoothstep(0.,2.2,p.y);}
    static float4 pier(float2 p,constant U&u,texture2d<float> X,texture2d<float> Y){float x=p.x,e0=u.B.x,a=0.;float3 c=glow(p,u,Y);
     float2 t=spot(p,u);float w=(t.x>0.&&t.x<1.&&t.y>0.&&t.y<1.)?X.sample(tex,up(t),level(.6)).r:0.;
     c=mix(c,float3(1.,.90,.73)*1.06*u.K,w*step(.001f,u.K)*min(1.f,u.K*1.2f));a=w*min(1.f,u.K*1.6f);
     if(x>e0){float px=x-e0-.35,at=floor(px/2.6+.5),y=p.y-DECK;
      float dk=smoothstep(0.,.03,.10-abs(y+.10));
      float post=(1.-smoothstep(0.,.02,abs(px-2.6*at-(h(float2(at,3.))-.5)*(.30+.10*y))-.062-.025*h(float2(at,8.))))*step(p.y,DECK);
      float beam=1.-smoothstep(0.,.02,abs(y+.42)-.03),m=max(max(dk,post),beam);
      c=mix(c,float3(.0040,.0066,.0080),m);a=max(a,m);
      float lx=x-e0-u.WX-3.2,li=floor(lx/5.4+.5),dx=lx-5.4*li;
      if(li>=0.&&li<9.){float on=smoothstep(0.,.5,u.T*1.6-(8.-li)*.09);
       float pole=(1.-smoothstep(0.,.02,abs(dx)-.028))*step(DECK,p.y)*step(p.y,DECK+1.75);c=mix(c,float3(.006,.009,.011),pole);a=max(a,pole);
       float r=length(float2(dx,y-1.78));c+=float3(1.,.70,.40)*on*((1.-smoothstep(.07,.115,r))*1.3+.010/(r*r+.03)*exp(-r*.9)*smoothstep(0.,1.6,p.y));}}
     return float4(c,a);}
    static float2 slope(float2 p,float fp,float T,thread float&miss){float2 s=float2(0);miss=0.;float f=.22,a=.034;
     for(int i=0;i<7;i++){float k=1.-smoothstep(.2,.75,fp*f);
      if(k>0.){float2 q=p*f*float2(.62,1.15)+float2(T*.10*(1.+float(i)*.35),T*.22*(1.+float(i)*.2))+float(i)*17.3;
       q=float2x2(float2(.94,.34),float2(-.34,.94))*q;if(i%2==1)q=float2x2(float2(.8,-.6),float2(.6,.8))*q;s+=k*a*nd(q).yz;}
      miss+=(1.-k)*a*a*.9;f*=1.93;a*=.90;}
     return s;}
    fragment float4 night(float4 at [[position]],constant U&u [[buffer(0)]],texture2d<float> X [[texture(0)]],texture2d<float> Y [[texture(1)]]){
     float2 f=float2(at.x,u.R.y-at.y);float3 acc=float3(0);
     for(int i=0;i<samples;i++){float k=float(i)+u.N;
      float2 j=float2(h(f.xy*.0137+k*1.71),h(f.yx*.0191+k*2.37+3.)),j2=float2(h(j*91.7+.3),h(j.yx*73.1+.7));
      float2 uv=(f+j-.5-.5*u.R)/u.R.y;float3 rd=normalize(float3(uv.x,uv.y-u.HY,FL)),ro=float3(0,EYE,0),c;
      float2 hp=(ro+rd*(D/rd.z)).xy;
      if(rd.y>=0.)c=sky(rd);
      else{float3 w=ro-rd*EYE/rd.y;float d=length(w-ro),ms;float2 s=slope(w.xz,min(d*d/(u.R.y*FL*EYE)*.55+.001,8.),u.T,ms);
       s+=sqrt(-2.*log(max(j2.x,1e-4f))*ms)*float2(cos(6.283*j2.y),sin(6.283*j2.y));s*=mix(1.,.45,smoothstep(20.,200.,d));
       float3 M=normalize(float3(-s.x,1.,-s.y)),r=reflect(rd,M);r.y=abs(r.y)+.0005;
       float fr=.02+.98*pow(1.-max(dot(-rd,M),0.f),5.);float3 q=sky(normalize(r));
       if(w.z<D){float3 e=w+r*(D-w.z)/max(r.z,.01f);float4 E=pier(e.xy,u,X,Y);float keep=smoothstep(.20,.40,f.y/u.R.y);q=q*(1.-E.a*keep)+E.rgb*mix(.05,1.5,keep);}
       c=q*fr*1.05+float3(.0006,.0030,.0078);c=mix(c,float3(.045,.045,.085),smoothstep(60.,900.,d)*.5);}
      if(hp.y>0.)c+=glow(hp,u,Y);
      acc+=min(c,float3(1.15));}
     acc/=float(samples);acc=acc/(1.+max(acc-.75,0.)*.35);
     acc=pow(acc,float3(1./2.2));acc+=(h(f*.731+.17+u.N)-.5)*.013;return float4(acc,1);}

    // Day: the water from above, with the shadows of the pier and the boat.
    static float fbm(float2 p){float a=.5,s=0.;for(int i=0;i<6;i++){s+=a*n(p);p=float2x2(float2(1.6,1.2),float2(-1.2,1.6))*p;a*=.5;}return s;}
    constant float HW=1.75;
    static float2x2 rot(float a){return float2x2(float2(cos(a),sin(a)),float2(-sin(a),cos(a)));}
    static float hull(float2 p){p.y=-p.y;float y=clamp((p.y+2.1)/4.5,0.,1.),w=mix(.60,.84,smoothstep(0.,.35,y))*sqrt(max(0.,1.-pow(max(y-.38,0.)/.62,2.1)));return max(abs(p.x)-w,max(-2.1-p.y,p.y-2.4));}
    static float deck(float2 p){return max(abs(p.x)-HW,-5.6-p.y);}
    static float cap(float2 p,float2 s,float l){float y=p.y+4.9,m=1e3;for(int k=0;k<2;k++)for(int j=0;j<5;j++){float2 q=float2(p.x-(k==0?-1.:1.)*(HW+.02),y-3.3*float(j));m=min(m,length(q-s*clamp(dot(q,s),0.f,l))-.15f);}return m;}
    static float2 bp(float2 p,float t){return rot(-.13)*(p-float2(-3.45,.35+.03*sin(t*.7)));}
    static float2 place(float2 f,float2 R){float2 u=(f-.5*R)/R.y*17.;u.x-=(R.x/R.y-1.6)*17.*.5;return rot(.17)*(u-float2(6.9,1.2));}
    static float3 water(float2 p,float T){
     float2 q=p+float2(fbm(p*.35+T*.03),fbm(p*.35+9.-T*.02))*1.4;float d=fbm(q*.16+3.);
     float3 c=mix(float3(.003,.030,.044),float3(.008,.082,.094),smoothstep(.25,.75,d));
     float2 s=float2(0);float f=1.5,a=.9;for(int i=0;i<5;i++){float2 r=rot(.5*float(i)+.3)*p*f*float2(1.,.55)+T*float2(.25,.12)*(1.+float(i)*.3)+float(i)*7.;s+=a*nd(r).yz;f*=1.85;a*=.74;}
     float l=dot(s,normalize(float2(-.8,.55)));c*=max(.35,1.+.30*l);c+=float3(.9,.86,.70)*pow(max(l*.36,0.),7.)*.9*smoothstep(.35,.7,n(p*9.+T));
     return c;}
    fragment float4 day(float4 at [[position]],constant U&u [[buffer(0)]]){
     float2 f=float2(at.x,u.R.y-at.y);float T=u.T;float3 A=float3(0);float2 sun=normalize(float2(1.,-.50));
     for(int i=0;i<samples;i++){float k=float(i)+u.N;float2 j=float2(h(f*.013+k*1.7),h(f.yx*.019+k*2.3)),p=place(f+j,u.R);
      if(deck(p)<-.12)continue;
      float3 c=water(p,T);
      float2 wob=float2(n(p*2.2+T*.3)-.5,n(p*2.2+8.-T*.2)-.5)*.16;
      float sh=max(1.-smoothstep(-.10,.10,deck(p-sun*2.3+wob)),1.-smoothstep(-.1,.1,hull(bp(p-sun*.55+wob,T))));
      sh=max(sh,1.-smoothstep(-.07,.07,cap(p-sun*2.3+wob,sun,1.35)));c*=1.-.66*sh;
      c+=float3(.30,.42,.40)*(1.-smoothstep(0.,.07,abs(hull(bp(p,T)))-.05*n(p*7.+T)))*.22;
      A+=c;}
     A/=float(samples);
     float2 v=f/u.R;A*=1.-u.V*.42*(1.-smoothstep(0.,.62,v.x))*(1.-smoothstep(.2,1.,v.y));
     A=pow(A/(A+.55)*1.45,float3(1./2.2));
     return float4(A+(h(f*.73+u.N)-.5)*.014,1);}
    """
}
