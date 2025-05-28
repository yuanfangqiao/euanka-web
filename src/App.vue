<template>
  <div class="game-container">
    <!-- 对话框组件 -->
    <div id="dialog" class="dialog-container">
      <div class="dialog-content">
        <div class="speaker">{{ currentSpeaker }}</div>
        <div class="message">{{ currentMessage }}</div>

        <!-- 输入区域 -->
        <div class="input-section">
          <input
            type="text"
            v-model="playerInput"
            placeholder="输入你的回应..."
            @keyup.enter="handlePlayerInput"
            class="game-input"
            ref="textInput"
            :disabled="isRecording"
          />
          <button
            @click="toggleVoiceInput"
            :class="{
              'voice-active': isRecording,
              'voice-available': isVoiceAvailable
            }"
            class="voice-btn"
            type="button"
          >
            O {{ voiceButtonText }}
          </button>
        </div>

        <div class="hint">
          {{ inputHint }}
          <span v-if="isRecording" class="recording-indicator">● 录音中</span>
        </div>
      </div>
    </div>

    <!-- Three.js 画布容器 -->
    <div class="canvas-container" ref="screenDom"></div>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, onMounted, watchEffect, onUnmounted, computed, nextTick, onBeforeUnmount } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader'
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader'
import { Reflector } from 'three/examples/jsm/objects/Reflector'
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js'
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js'
import Stats from 'three/addons/libs/stats.module.js'
import { GUI } from 'three/addons/libs/lil-gui.module.min.js'
//import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
// import { initWasmModule, getLipSyncData } from 'rhubarb-lip-sync-wasm/dist/wasm-loader'
import axios from 'axios'
import { lipsyncMouthMapping } from '@/constants/visemes-mapping'
import { MicVAD } from '@ricky0123/vad-web'

import { Buffer } from 'buffer'
if (typeof window !== 'undefined') window.Buffer = Buffer

var screenDom = ref(null)
let animationFrameId = null
var scene, renderer, camera, stats
var model, skeleton, mixer, clock
const crossFadeControls = []
var idleAction, walkAction, runAction
var idleWeight, walkWeight, runWeight
var actions, settings
var singleStepMode = false
var sizeOfNextStep = 0
// 变形目标
const meshesWithMorph = ref([])
const morphValues = reactive({})

// 对话相关
// 新增语音识别相关
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition
const isVoiceAvailable = ref(!!SpeechRecognition)
const recognition = isVoiceAvailable.value ? new SpeechRecognition() : null

// 响应式状态
const currentSpeaker = ref('NPC')
const currentMessage = ref('你好，旅行者！')
const inputHint = ref('按回车发送或空格切换语音')
const playerInput = ref('')
const isRecording = ref(false)
const useVoice = ref(false)
const textInput = ref(null)

// websocket响应式数据
const newMessage = ref('') // 用户输入的新消息
const messages = ref([]) // 接收到的消息列表
const socket = ref(null) // WebSocket 实例
const playerQueue = ref([])
const playerState = ref(0)
let audioInterval = null
// 音频示例
const audioRef = ref(null)
// 发音列表
const phonemesRef = ref(null)

// vad
let myvad = null
let vadTimer = null // vad定时器，用于检测1s内人声是否停止，1s内停止，可认为是vad误触，直接忽略，1s内未停止，则认为是人声，已自动跳过当前对话
let audioContext
const isCalling = defineModel()
const isReturnError = ref(false)
let audioChunks = []
const taskQueue = ref([])
const running = ref(false)
let ctrl = new AbortController()
const audioPlayQueue = ref([])
const base64List = ref([])
const playing = ref(false)
const skipDisabled = ref(true)
const stop = ref(false)
const timbre = ref([1])
const allVoice = ref([])
const callDisabled = ref(true)
const outputData = ref([])

// new audio
let audioWorkletNode
let audioStrem
let vadDetecting = false

// 显示对话框
function showDialog(speaker, message) {
  let isDialogOpen = false
  const dialog = document.getElementById('dialog')
  dialog.querySelector('.speaker').textContent = speaker
  dialog.querySelector('.message').textContent = message
  dialog.style.display = 'block'
  isDialogOpen = true
}

// 隐藏对话框
function hideDialog() {
  let isDialogOpen = false
  const dialog = document.getElementById('dialog')
  dialog.style.display = 'none'
  isDialogOpen = false
}

// 初始化渲染
function init() {
  const container = document.getElementById('container')

  // 示例使用：当与NPC交互时
  showDialog('派蒙', '你好')

  // 在Three.js代码中添加控制逻辑

  // 绑定键盘事件
  // document.addEventListener('keydown', (e) => {
  //   if (e.code === 'Space' && isDialogOpen) {
  //     hideDialog()
  //     e.preventDefault() // 阻止默认滚动行为
  //   }
  // })

  clock = new THREE.Clock()

  scene = new THREE.Scene()
  scene.background = new THREE.Color(0xa0a0a0)
  //scene.fog = new THREE.Fog(0xa0a0a0, 10, 50);

  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x8d8d8d, 3)
  hemiLight.position.set(0, 20, 0)
  scene.add(hemiLight)

  // 光照
  const dirLight = new THREE.DirectionalLight(0xffffff, 3)
  dirLight.position.set(5, 10, 10)
  dirLight.castShadow = true
  dirLight.shadow.camera.top = 2
  dirLight.shadow.camera.bottom = -2
  dirLight.shadow.camera.left = -2
  dirLight.shadow.camera.right = 2
  dirLight.shadow.camera.near = 0.1
  dirLight.shadow.camera.far = 40
  scene.add(dirLight)

  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(100, 100),
    new THREE.MeshPhongMaterial({ color: 0xcbcbcb, depthWrite: false })
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.receiveShadow = true
  scene.add(mesh)

  const loader = new FontLoader()
  loader.load('./font/gentilis_regular.typeface.json', function (font) {
    const textGeo = new TextGeometry('hello', {
      font: font,
      size: 18,
      depth: 5,
      curveSegments: 32,
      bevelEnabled: true,
      bevelThickness: 0.5,
      bevelSize: 0.5,
      bevelSegments: 8
    })
    textGeo.computeBoundingBox()

    const textMaterial = new THREE.MeshPhongMaterial({ color: '#ffe4a6', specular: 0xffffff })
    const mesh = new THREE.Mesh(textGeo, textMaterial)
    mesh.position.x = -55
    mesh.position.y = 4.95
    mesh.position.z = -14.55

    mesh.castShadow = true
    mesh.receiveShadow = true
    scene.add(mesh)
  })

  // 模型加载
  let dracoLoader = new DRACOLoader()
  dracoLoader.setDecoderPath('./draco/gltf/')
  dracoLoader.setDecoderConfig({ type: 'js' })
  let gltfLoader = new GLTFLoader()
  gltfLoader.setDRACOLoader(dracoLoader)
  gltfLoader.load('./models/gltf/pimon_demo03.glb', (gltf) => {
    console.log('init gltf:', gltf)
    scene.add(gltf.scene)

    model = gltf.scene
    // 在加载模型后调整模型大小
    model.scale.set(0.1, 0.1, 0.1) // 例如，将模型缩小10倍
    scene.add(model)

    // 获取动画
    const mixer = new THREE.AnimationMixer(model)
    const clip = gltf.animations[0]
    const action = mixer.clipAction(clip)
    action.play()

    model.traverse(function (object) {
      if (object.isMesh) {
        object.castShadow = true
        //
        console.log('object.isMesh:', object.isMesh)
        console.log('object:', object)
        console.log('Mesh:', object.name)
        console.log('材质参数:', object.material) // 查看材质属性（颜色、贴图等）
        if (object.morphTargetInfluences) {
          meshesWithMorph.value.push(object)
          // 不是很理解 首次加载放进去？
          if (Object.keys(morphValues).length === 0) {
            Object.keys(object.morphTargetDictionary).forEach((name) => {
              morphValues[name] = 0
            })
          }
          console.log('变形目标:', JSON.stringify(object.morphTargetDictionary)) // 输出形变目标名称
        }
      }
    })

    function animate() {
      animationFrameId = requestAnimationFrame(animate)
      const deltaTime = clock.getDelta()
      mixer.update(deltaTime)
      useFrame()
      renderer.render(scene, camera)
    }
    animate()
  })

  renderer = new THREE.WebGLRenderer({ antialias: true })
  renderer.setPixelRatio(window.devicePixelRatio)
  renderer.setSize(window.innerWidth, window.innerHeight)
  console.log('render size ', window.innerWidth, ' ', window.innerHeight)
  renderer.shadowMap.enabled = true
  screenDom.value.appendChild(renderer.domElement)

  // 创建辅助坐标轴
  let axes = new THREE.AxesHelper(5)
  scene.add(axes)

  // 创建镜头
  camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 1, 75)
  camera.position.set(0, 1, 3)
  // camera.lookAt(0, 1, 2)

  // 添加控制器
  let controls = new OrbitControls(camera, renderer.domElement)
  controls.target.set(0, 0.1, -0.2) // 通过控制器设置目标点
  controls.update()
  // camera.lookAt(new THREE.Vector3(0, 1, 2)) // 显式创建 Vector3 对象

  stats = new Stats()
  screenDom.value.appendChild(stats.dom)

  window.addEventListener('resize', onWindowResize)
}

// 跳过当前片段
const skipVoice = async () => {
  // 打断前记录一下打断时间或vad触发事件
  /*
  vadStartTime.value = +new Date()
  if (!skipDisabled.value) {
    if (
      outputData.value[outputData.value.length - 1]?.type === 'BOT' &&
      outputData.value[outputData.value.length - 1].audio === ''
    ) {
      outputData.value[outputData.value.length - 1].audio = mergeBase64ToBlob(allVoice.value)
    }
    base64List.value = []
    audioPlayQueue.value = []
    // 跳过之后，只保留当前时间点两秒内到之后的音频片段
    console.log(
      '截取前长度:',
      taskQueue.value.map((item) => item.time)
    )
    let startIndex = taskQueue.value.findIndex((item) => item.time >= vadStartTime.value - 1000)
    if (startIndex !== -1) {
      taskQueue.value = taskQueue.value.slice(startIndex)
      console.log(
        '截取后长度:',
        taskQueue.value.map((item) => item.time),
        vadStartTime.value
      )
    }
    stop.value = true
    audioDOM.pause()
    setTimeout(() => {
      skipDisabled.value = true
    }, 300)
    try {
      playing.value = false
      await stopMessage()
      stop.value = false
      // playing.value = false;
      buildConnect()
      // cancelAnimationFrame(animationFrameId.value);
    } catch (err) {}
  }
    */
}

// vad
const vadStart = async () => {
  myvad = await MicVAD.new({
    onSpeechStart: () => {
      console.log('Speech start detected')
      // if (!skipDisabled.value) {
      vadTimer && clearTimeout(vadTimer)
      vadTimer = setTimeout(() => {
        console.log('打断时间: ', +new Date())
        skipVoice()
      }, 500)
      // }

      vadDetecting = true
    },

    onFrameProcessed: (probabilities: any, frame: Float32Array) => {
      // console.log('onFrameProcessed start detected', frame)
      if (vadDetecting) {
        console.log('onFrameProcessed start detected', frame)
        // 1. 转换为 Int16 PCM
        const pcmData = float32ToInt16(frame)
        // 2. 获取底层的 ArrayBuffer
        const pcmBuffer = pcmData.buffer
        // 3. 发送
        socket.value.send(pcmBuffer)
      }
    },

    onSpeechEnd: (audio) => {
      // 这里是完整的音频
      vadTimer && clearTimeout(vadTimer)
      console.log('onSpeechEnd,', audio)
      // debugger;
      // do something with `audio` (Float32Array of audio samples at sample rate 16000)...
      vadDetecting = false
      socket.value.send('{"end": true}')
    },
    baseAssetPath: '/'
  })
  console.log('vad: ', myvad)
  myvad.start()
}

// 假设audioBuffer是Web Audio API获取的Float32Array
function float32ToInt16(audioBuffer) {
    const int16Buffer = new Int16Array(audioBuffer.length);
    for (let i = 0; i < audioBuffer.length; i++) {
        // 将浮点数范围[-1,1]映射到Int16范围[-32768,32767]
        let intVal = Math.floor(audioBuffer[i] * 0x7FFF); // 乘以32767后取整
        // 处理溢出（确保在Int16范围内）
        intVal = Math.max(-32768, Math.min(32767, intVal));
        int16Buffer[i] = intVal;
    }
    return int16Buffer;
}

const initRecording = async () => {
  // if (socket) {
  //     socket.close();
  // }
  // socket = new WebSocketService(
  //     `/ws/stream${window.location.search}&uid=${getNewUserId()}&service=minicpmo-server`
  // );
  // socket.connect();
  // 建立连接后稍等一会儿再传送数据
  // await startRecording()
  await vadStart()
}

// 单片语音长度(单位：ms)
const voicePerLength = 200

// 图片计数，算出在哪一次发送语音时，同时发送图片。例如一片语音100ms，一秒钟发送一次语音，即发送的第10片语音时需要带一张图片
const maxCount = 1000 / voicePerLength
const getChunkLength = (sampleRate) => {
  return sampleRate * (voicePerLength / 1000)
}

// 当队列中任务数大于0时，开始处理队列中的任务
const addQueue = (time, item) => {
  taskQueue.value.push({ func: item, time })
  if (taskQueue.value.length > 0 && !running.value) {
    running.value = true
    processQueue()
  }
}
const processQueue = () => {
  const item = taskQueue.value.shift()
  if (item?.func) {
    item.func().then(() => {
      console.warn('shift!!!!!!!!!')
      processQueue()
    })
  } else {
    running.value = false
  }
}

const startRecordingOld = async () => {
  // 获取用户音频流
  // const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  // 创建 AudioContext 和 MediaStreamAudioSourceNode
  // audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 })
  // const source = audioContext.createMediaStreamSource(stream)
  /*
  analyser.value = audioContext.createAnalyser()
  // 将音频节点连接到分析器
  source.connect(analyser.value)
  // 分析器设置
  analyser.value.fftSize = 256
  const bufferLength = analyser.value.frequencyBinCount
  dataArray.value = new Uint8Array(bufferLength)
  // 开始绘制音波
  drawBars()
  */
  // 创建 ScriptProcessorNode 用于捕获音频数据
  // const processor = audioContext.createScriptProcessor(256, 1, 1)
  // processor.onaudioprocess = (event) => {
  //   if (!isCalling.value) return
  //   if (isReturnError.value) {
  //     stopRecording()
  //     return
  //   }
  //   const data = event.inputBuffer.getChannelData(0)
  //   audioChunks.push(new Float32Array(data))
  //   console.log('onaudioprocess event, data:', data)
  //   // 检查是否已经收集到1秒钟的数据
  //   const totalBufferLength = audioChunks.reduce((total, curr) => total + curr.length, 0)
  //   const chunkLength = getChunkLength(audioContext.sampleRate)
  //   if (totalBufferLength >= chunkLength) {
  //     // 合并到一个完整的数据数组，并裁剪成1秒钟
  //     const mergedBuffer = mergeBuffers(audioChunks, totalBufferLength)
  //     const oneSecondBuffer = mergedBuffer.slice(0, chunkLength)
  //     // 保存并处理成WAV格式
  //     addQueue(+new Date(), () => saveAudioChunk(oneSecondBuffer, +new Date()))
  //     // 保留多余的数据备用
  //     audioChunks = [mergedBuffer.slice(chunkLength)]
  //   }
  // }
  // source.connect(processor)
  // processor.connect(audioContext.destination)
}

const startRecording = async () => {
  // 防止重复初始化
  // if (this.streaming) return、

  // 初始化 AudioContext
  audioContext = new (window.AudioContext || window.webkitAudioContext)()

  // 添加 AudioWorklet 模块
  const audioWorkletProcessor = `
        class PCMProcessor extends AudioWorkletProcessor {
          constructor() {
            super();
          }

          process(inputs, outputs, parameters) {
            const input = inputs[0];
            if (input.length > 0) {
              const channelData = input[0];
              // 将 Float32Array 转换为 Int16Array
              const buffer = new Int16Array(channelData.length);
              for (let i = 0; i < channelData.length; i++) {
                buffer[i] = Math.min(1, channelData[i]) * 0x7FFF;
              }
              // 将 Int16Array 转换为 Uint8Array
              const byteBuffer = new Uint8Array(buffer.buffer);
              // 发送音频数据到主线程
              this.port.postMessage(byteBuffer);
            }
            return true;
          }
        }

        registerProcessor('pcm-processor', PCMProcessor);
      `
  const blob = new Blob([audioWorkletProcessor], { type: 'application/javascript' })
  const url = URL.createObjectURL(blob)
  await audioContext.audioWorklet.addModule(url)

  // 创建 AudioWorkletNode
  audioWorkletNode = new AudioWorkletNode(audioContext, 'pcm-processor')

  // 处理 AudioWorkletNode 发送的数据
  audioWorkletNode.port.onmessage = (event) => {
    const byteBuffer = event.data
    // 发送 PCM 数据到服务器
    // this.socket.emit('audio-stream', byteBuffer)

    // 计算音频数据的平均值，用于检测是否为静音
    let sum = 0
    for (let i = 0; i < byteBuffer.length; i += 2) {
      const sample = byteBuffer[i] | (byteBuffer[i + 1] << 8)
      sum += Math.abs(sample)
    }
    const avg = sum / (byteBuffer.length / 2)
    // console.log(`发送音频数据长度: ${byteBuffer.length} bytes, 平均值: ${avg}`)
  }

  // 获取麦克风权限并连接音频流
  try {
    audioStrem = await navigator.mediaDevices.getUserMedia({ audio: true })
    const source = audioContext.createMediaStreamSource(audioStrem)
    source.connect(audioWorkletNode)
    audioWorkletNode.connect(audioContext.destination)
    // streaming = true
    console.log('录音已开始')
  } catch (err) {
    console.error('获取麦克风权限失败:', err)
  }

  // 初始化 AudioContext 用于播放接收的音频
  // audioContext = new (window.AudioContext || window.webkitAudioContext)()

  /*
  analyser.value = audioContext.createAnalyser()
  // 将音频节点连接到分析器
  source.connect(analyser.value)
  // 分析器设置
  analyser.value.fftSize = 256
  const bufferLength = analyser.value.frequencyBinCount
  dataArray.value = new Uint8Array(bufferLength)
  // 开始绘制音波
  drawBars()
  */

  // 创建 ScriptProcessorNode 用于捕获音频数据

  /*
  const processor = audioContext.createScriptProcessor(256, 1, 1)

  processor.onaudioprocess = (event) => {
    if (!isCalling.value) return
    if (isReturnError.value) {
      stopRecording()
      return
    }
    const data = event.inputBuffer.getChannelData(0)
    audioChunks.push(new Float32Array(data))
    console.log('onaudioprocess event, data:', data)
    // 检查是否已经收集到1秒钟的数据
    const totalBufferLength = audioChunks.reduce((total, curr) => total + curr.length, 0)
    const chunkLength = getChunkLength(audioContext.sampleRate)
    if (totalBufferLength >= chunkLength) {
      // 合并到一个完整的数据数组，并裁剪成1秒钟
      const mergedBuffer = mergeBuffers(audioChunks, totalBufferLength)
      const oneSecondBuffer = mergedBuffer.slice(0, chunkLength)
      // 保存并处理成WAV格式
      addQueue(+new Date(), () => saveAudioChunk(oneSecondBuffer, +new Date()))
      // 保留多余的数据备用
      audioChunks = [mergedBuffer.slice(chunkLength)]
    }
  }

  source.connect(processor)
  processor.connect(audioContext.destination)
  */
}

const stopRecording = () => {
  isCalling.value = false
  if (animationFrameId.value) {
    cancelAnimationFrame(animationFrameId.value)
  }
  if (audioContext && audioContext.state !== 'closed') {
    audioContext.close()
  }
  ctrl.abort()
  ctrl = new AbortController()
  taskQueue.value = []
  audioPlayQueue.value = []
  base64List.value = []
  isReturnError.value = false
  skipDisabled.value = true
  playing.value = false
  // audioDOM.pause()
  // stopMessage()
  // if (socket) {
  //   socket.close()
  // }
  if (
    outputData.value[outputData.value.length - 1]?.type === 'BOT' &&
    outputData.value[outputData.value.length - 1].audio === '' &&
    allVoice.value.length > 0
  ) {
    // outputData.value[outputData.value.length - 1].audio = mergeBase64ToBlob(allVoice.value)
  }
  myvad && myvad.destroy()
}
const getStopValue = () => {
  return stop.value
}
const getPlayingValue = () => {
  return playing.value
}
const getStopStatus = () => {
  return localStorage.getItem('canStopByVoice') === 'true'
}

const writeString = (view, offset, string) => {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i))
  }
}

const floatTo16BitPCM = (output, offset, input) => {
  for (let i = 0; i < input.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, input[i]))
    output.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
}

// audio buffer to wav file, need add 44 length header
const encodeWAV = (samples, sampleRate) => {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const numChannels = 1
  const bitsPerSample = 16

  /* WAV 标头 */
  writeString(view, 0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeString(view, 8, 'WAVE')
  writeString(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, numChannels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, (sampleRate * numChannels * bitsPerSample) / 8, true)
  view.setUint16(32, (numChannels * bitsPerSample) / 8, true)
  view.setUint16(34, bitsPerSample, true)
  writeString(view, 36, 'data')
  view.setUint32(40, samples.length * 2, true)

  /* PCM 数据 */
  floatTo16BitPCM(view, 44, samples)

  return new Blob([view], { type: 'audio/wav' })
}

const saveAudioChunk = (buffer, timestamp) => {
  return new Promise((resolve) => {
    if (!getStopStatus() && getPlayingValue()) {
      resolve()
      return
    }
    const wavBlob = encodeWAV(buffer, audioContext.sampleRate)
    let reader = new FileReader()
    reader.readAsDataURL(wavBlob)

    reader.onloadend = async function () {
      let base64data = reader.result.split(',')[1]
      if (!base64data) {
        resolve()
        return
      }
      const obj = {
        uid: getNewUserId(),
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'input_audio',
                input_audio: {
                  data: base64data,
                  format: 'wav',
                  timestamp: String(timestamp)
                }
              }
            ]
          }
        ]
      }
      // socket.send(JSON.stringify(obj));
      // socket.on('message', data => {
      //     console.log('message: ', data);
      //     delayTimestamp.value = +new Date() - timestamp;
      //     delayCount.value = taskQueue.value.length;
      //     resolve();
      // });
      // 将Base64音频数据发送到后端
      try {
        // await sendMessage(obj)
        // delayTimestamp.value = +new Date() - timestamp
        // delayCount.value = taskQueue.value.length
      } catch (err) {}
      resolve()
    }
  })
}
const mergeBuffers = (buffers, length) => {
  const result = new Float32Array(length)
  let offset = 0
  for (let buffer of buffers) {
    result.set(buffer, offset)
    offset += buffer.length
  }
  return result
}

// 差值更新
const lerpMorphTarget = (target, value: number, speed = 0.1) => {
  meshesWithMorph.value.forEach((mesh) => {
    if (!mesh.morphTargetDictionary || !mesh.morphTargetInfluences) {
      return
    }
    //console.log('lerpMorphTarget hrese', target)
    const index = mesh.morphTargetDictionary[target]
    if (!index) {
      return
    }
    const current = mesh.morphTargetInfluences[index]
    mesh.morphTargetInfluences[index] = THREE.MathUtils.lerp(current, value, speed)
  })
}

// 更新帧动画
function useFrame() {
  // todo 眼镜动画

  // TODO 需要面部动画

  // 语音和口型同步
  const appliedMorphTargets: any[] = []
  if (phonemesRef.value && playerState.value == 1) {
    let currentTime = audioRef.value.currentTime
    for (let i = 0; i < phonemesRef.value.mouthCues.length; i++) {
      const mouthCue = phonemesRef.value.mouthCues[i]
      if (currentTime >= mouthCue.start && currentTime <= mouthCue.end) {
        console.log('current mouth id', mouthCue.value)
        appliedMorphTargets.push(lipsyncMouthMapping[mouthCue.value])
        lerpMorphTarget(lipsyncMouthMapping[mouthCue.value], 1, 0.2)
        break
      }
    }
  }

  // 重置未使用的口型
  Object.values(lipsyncMouthMapping).forEach((value) => {
    if (appliedMorphTargets.includes(value)) {
      return
    }
    lerpMorphTarget(value, 0, 0.5)
  })
}

// 监听变形值变化, 用不上
// watchEffect(() => {
//   meshesWithMorph.value.forEach((mesh) => {
//     Object.entries(morphValues).forEach(([name, value]) => {
//       const index = mesh.morphTargetDictionary[name]
//       if (index !== undefined) {
//         mesh.morphTargetInfluences[index] = value
//       }
//     })
//   })
// })

// 语音按钮文本计算属性
const voiceButtonText = computed(() => {
  if (!isVoiceAvailable.value) return '不可用'
  return isRecording.value ? '停止录音' : '语音输入'
})

// 初始化语音识别
const initSpeechRecognition = () => {
  if (SpeechRecognition) {
    recognition.value = new SpeechRecognition()
    recognition.value.lang = 'zh-CN'
    recognition.value.continuous = false

    recognition.value.onresult = (event) => {
      const transcript = event.results[0][0].transcript
      playerInput.value = transcript
      handlePlayerInput()
    }

    recognition.value.onerror = (event) => {
      console.error('语音识别错误:', event.error)
      isRecording.value = false
    }
  }
}

// 语音输入切换
const toggleVoiceInput = () => {
  useVoice.value = !useVoice.value
  if (useVoice.value) {
    startVoiceRecognition()
    initRecording()
  } else {
    stopVoiceRecognition()
  }
}

// 开始语音识别
const startVoiceRecognition = () => {
  if (recognition.value) {
    recognition.value.start()
    isRecording.value = true
    inputHint.value = '请开始说话...'
  }
}

// 停止语音识别
const stopVoiceRecognition = () => {
  if (recognition.value) {
    recognition.value.stop()
    isRecording.value = false
    inputHint.value = '按回车发送或空格切换语音'
  }
}

// 处理玩家输入
const handlePlayerInput = () => {
  if (playerInput.value.trim()) {
    console.log('玩家输入:', playerInput.value)
    sendTextMessage(playerInput.value)
    // 触发自定义事件
    // emit('player-response', playerInput.value)
    playerInput.value = ''
  }
  nextTick(() => textInput.value?.focus())
}

// 事件监听器
const keydownHandler = (e: any) => {
  console.log(`keydownHandler:${e.code}`)
  if (e.code === 'Space') {
    toggleVoiceInput()
    e.preventDefault()
  }
  if (e.code === 'Enter') {
    // console.log('玩家输入:', playerInput.value)
  }
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight
  camera.updateProjectionMatrix()
  renderer.setSize(window.innerWidth, window.innerHeight)
}

function initWebsocket() {
  const wsUrl = 'ws://192.168.0.105:8180/ws/chat' // 替换为你的 WebSocket 服务器地址
  socket.value = new WebSocket(wsUrl)

  // 监听连接打开事件
  socket.value.onopen = () => {
    console.log('websocket connected')
  }

  // 监听消息接收事件
  socket.value.onmessage = (event) => {
    const message = JSON.parse(event.data) // 假设消息是 JSON 格式
    messages.value.push(message) // 将消息添加到列表中
    console.log('websocket recv msg:', message)
    processWsMessage(event.data)
  }

  // 监听错误事件
  socket.value.onerror = (error) => {
    console.error('websocket err:', error)
  }

  // 监听连接关闭事件
  socket.value.onclose = () => {
    console.log('websocket connection closed')
  }
}

const processWsMessage = (msg) => {
  let jsonData = JSON.parse(msg)
  console.log('websocket rev:', msg)
  if (jsonData.action == 'started') {
    console.log('握手成功')
  } else if (jsonData.topic == 'asr.ing') {
    // this.setResult(JSON.parse(jsonData.nlg));
    let asr = jsonData.text
    // this.addChatMessage(asr, 'sent')
  } else if (jsonData.topic == 'dm.result') {
    // this.setResult(JSON.parse(jsonData.nlg));
    let nlg = jsonData.dm.nlg
    // 新开一行
    // this.addChatMessage('', 'received')
    // this.addChatMessage(nlg, 'received')
    // 放入播放
    let audioUrl = jsonData.dm.audioUrl
    // this.audioQueue.push(audioUrl)
    playerQueue.value.push(jsonData)
    console.log('playerQueue push jsonData:', jsonData)
  } else if (jsonData.action == 'error') {
    console.log('出错了:', jsonData)
  }
}

// 发送消息方法
const sendTextMessage = (userText) => {
  if (!userText.trim()) return // 防止空消息

  console.log(`sendTextMessage:${userText}`)
  const message = {
    topic: 'text.input', // 替换为当前用户信息
    text: userText
  }

  socket.value.send(JSON.stringify(message)) // 发送 JSON 格式的消息
  // newMessage.value = '' // 清空输入框
}

async function convertWavTo16kHzPCM(url) {
  const AudioContext = window.AudioContext || window.webkitAudioContext
  const audioContext = new AudioContext()

  // 1. 加载并解码音频文件
  const arrayBuffer = await fetch(url).then((res) => res.arrayBuffer())
  const audioBuffer = await audioContext.decodeAudioData(arrayBuffer)

  // 2. 计算目标采样率下的样本数
  const originalSampleRate = audioBuffer.sampleRate
  const targetSampleRate = 16000
  const duration = audioBuffer.duration
  const targetLength = Math.floor(targetSampleRate * duration)

  // 3. 创建 OfflineAudioContext 进行重采样
  const offlineCtx = new OfflineAudioContext(audioBuffer.numberOfChannels, targetLength, targetSampleRate)

  const sourceNode = offlineCtx.createBufferSource()
  sourceNode.buffer = audioBuffer
  sourceNode.connect(offlineCtx.destination)
  sourceNode.start()

  const renderedBuffer = await offlineCtx.startRendering()

  // 4. 提取 PCM 数据（16 位整数）
  const numChannels = renderedBuffer.numberOfChannels
  const pcmData = new Int16Array(targetLength)

  for (let i = 0; i < targetLength; i++) {
    let sum = 0
    for (let ch = 0; ch < numChannels; ch++) {
      sum += renderedBuffer.getChannelData(ch)[i] // 混音为单声道
    }
    const avg = sum / numChannels // 归一化为单声道
    pcmData[i] = Math.max(-32768, Math.min(32767, Math.floor(avg * 32767))) // 16 位整数转换
  }

  return pcmData
}

// 将 Int16Array 转换为 Base64 字符串（小端序）
function int16ArrayToBase64(pcmData: Int16Array): string {
  const buffer = new ArrayBuffer(pcmData.length * 2) // 每个 Int16 占 2 字节
  const view = new DataView(buffer)

  // 按小端序写入字节（低字节在前）
  for (let i = 0; i < pcmData.length; i++) {
    view.setInt16(i * 2, pcmData[i], true) // true 表示小端序
  }

  // 将 ArrayBuffer 转换为 Uint8Array
  const byteArray = new Uint8Array(buffer)

  // 转换为 Base64 字符串
  let binary = ''
  byteArray.forEach((byte) => (binary += String.fromCharCode(byte)))
  return btoa(binary)
}

// 方法不可用，因为需要nodejs
// Example usage with an AI agent's audio response
// async function generateLipSync(pcmBuffer: Buffer<ArrayBuffer>) {
//   try {
//     await loadWasm()
//     const result = await getLipSyncData(pcmBuffer)
//     // result.mouthCues contains an array of mouth shapes with timings
//     console.log(result.mouthCues)
//   } catch (error) {
//     console.error('Error generating lip sync:', error)
//   }
// }

const apiClient = axios.create({
  baseURL: 'http://192.168.0.102:3000', // 后端地址
  withCredentials: true, // 携带 Cookie
  headers: {
    'Content-Type': 'application/json'
  }
})

const sendAudioData = async (audioBase64) => {
  try {
    const response = await apiClient.post('/api/lip-sync', {
      audioPayload: audioBase64
    })
    return response.data
  } catch (error) {
    console.error('CORS Error:', error.response?.headers)
    throw error
  }
}

function initPlayer() {
  if (audioInterval) return // 防止重复启动
  audioInterval = setInterval(async () => {
    if (playerQueue.value.length !== 0 && playerState.value === 0) {
      playerState.value = 1
      let msgItem = playerQueue.value.shift()
      let text = msgItem.dm.nlg
      // // 示例使用：当与NPC交互时
      showDialog('派蒙', text)
      let audioUrl = msgItem.dm.audioUrl
      console.log('now player start audioUrl:', audioUrl)

      // 获取16k采样率pcm
      let pcmData = await convertWavTo16kHzPCM(audioUrl)
      console.log('16kHz PCM 数据:', pcmData)
      const audioBase64 = int16ArrayToBase64(pcmData)
      let lipsyncData = await sendAudioData(audioBase64)
      console.log('init player lipsyncData', lipsyncData)
      if (lipsyncData?.mouthCues?.mouthCues && lipsyncData.mouthCues.mouthCues.length > 0) {
        // 安全访问
        phonemesRef.value = lipsyncData.mouthCues
      }

      audioRef.value = new Audio(audioUrl)
      audioRef.value.play()
      audioRef.value.addEventListener('ended', () => {
        // 当前播放结束
        playerState.value = 0
        console.log('now player end audioUrl:', audioUrl)
      })
    }
  }, 100)
}

function cleanPlayer() {
  if (audioInterval) {
    clearInterval(audioInterval)
    timer = null
  }
}

onMounted(() => {
  // 初始化，加载模型渲染
  init()
  initWebsocket()
  initPlayer()
  document.addEventListener('keydown', keydownHandler)
})

onBeforeUnmount(() => {
  // 断开 WebSocket 连接
  if (socket.value) {
    socket.value.close()
    console.log('WebSocket 连接已手动关闭')
  }
})

onUnmounted(() => {
  // 清理资源
  cancelAnimationFrame(animationFrameId)
  renderer.dispose()
})
</script>

<style>
* {
  margin: 0;
  padding: 0;
}

.canvas-container {
  width: 100vw;
  height: 100vh;
}

.dialog-container {
  position: fixed;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  width: 500px;
  background: rgba(0, 0, 0, 0.8);
  border: 2px solid gold;
  border-radius: 10px;
  color: white;
  padding: 20px;
  display: none; /* 默认隐藏 */
  z-index: 1000;
}

.speaker {
  font-size: 1.2em;
  color: #ffd700;
  margin-bottom: 10px;
}

.message {
  font-size: 1.1em;
  line-height: 1.4;
  min-height: 30px;
}

.hint {
  text-align: right;
  color: #aaa;
  font-size: 0.9em;
}
.input-section {
  margin-top: 15px;
  display: flex;
  gap: 10px;
}

.game-input {
  flex: 1;
  padding: 8px 12px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid #444;
  border-radius: 4px;
  color: white;
  font-size: 16px;
}

.game-input:focus {
  outline: 2px solid gold;
}

.voice-btn {
  background: rgba(0, 128, 0, 0.3);
  border: 1px solid #4caf50;
  color: white;
  padding: 8px 15px;
  border-radius: 4px;
  cursor: pointer;
  transition: all 0.3s;
}

.voice-btn:hover {
  background: rgba(0, 128, 0, 0.5);
}

.voice-active {
  background: rgba(255, 0, 0, 0.3) !important;
  border-color: #ff4444 !important;
  animation: pulse 1s infinite;
}

@keyframes pulse {
  0% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.05);
  }
  100% {
    transform: scale(1);
  }
}

/* 移动端适配 */
@media (max-width: 768px) {
  .input-section {
    flex-direction: column;
  }

  .game-input {
    width: 100%;
  }

  .voice-btn {
    width: 100%;
    padding: 12px;
  }
}
</style>
