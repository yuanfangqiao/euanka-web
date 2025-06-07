// 远程播放可视化
const visualizeRemote = () => {
  // if (!isVisualizing.value) return

  // console.log('visualize')

  // 获取频率数据
  remoteAnalyser.getByteFrequencyData(remoteDataArrayRef.value)
  const isAllZero = remoteDataArrayRef.value.every((val) => val === 0)
  if (!isAllZero) {
    // console.log('!isAllZero')
  }

  // 计算音量级别（0-100%）
  let sum = 0
  let centerSum = 0
  const centerStart = Math.floor(remoteDataArrayRef.value.length * 0.4)
  const centerEnd = Math.floor(remoteDataArrayRef.value.length * 0.6)

  for (let i = 0; i < remoteDataArrayRef.value.length; i++) {
    // 应用高斯权重（两边小中间大）
    const weightedValue = remoteDataArrayRef.value[i] * gaussianWeight(i, remoteDataArrayRef.value.length)
    sum += weightedValue

    // 计算中心区域强度（人声主要频率）
    if (i >= centerStart && i <= centerEnd) {
      centerSum += remoteDataArrayRef.value[i]
    }
  }

  // console.log('remoteDataArrayRef', remoteDataArrayRef)

  const average = sum / remoteDataArrayRef.value.length
  remoteVolume.value = Math.min(100, Math.round((average * 100) / 128))

  // 计算中心区域强度百分比
  const centerAvg = centerSum / (centerEnd - centerStart + 1)
  remoteIntensity.value = Math.min(100, Math.round((centerAvg * 100) / 128))

  // 绘制语音频谱
  drawAudioSpectrum()

  // 继续循环
  remoteAnimationId = requestAnimationFrame(visualizeRemote)
}