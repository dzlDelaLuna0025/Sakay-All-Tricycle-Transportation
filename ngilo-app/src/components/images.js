const PROFILE_TYPES = ['image/jpeg', 'image/png'];
const PROFILE_MAX_BYTES = 1024 * 1024;

export const MESSAGE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MESSAGE_FILE_MAX_BYTES = 10 * 1024 * 1024;
const MESSAGE_MAX_SIDE = 1280;
const MESSAGE_MAX_LENGTH = 1_500_000;

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('The picture could not be read.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That file is not a valid picture.'));
    image.src = src;
  });
}

export async function readProfilePicture(file) {
  if (!PROFILE_TYPES.includes(file.type)) throw new Error('Profile picture must be a JPG or PNG image.');
  if (file.size > PROFILE_MAX_BYTES) throw new Error('Profile picture must be under 1 MB.');
  return readAsDataUrl(file);
}

export async function readMessageImage(file) {
  if (!MESSAGE_IMAGE_TYPES.includes(file.type)) throw new Error('Choose a JPG, PNG or WEBP picture.');
  if (file.size > MESSAGE_FILE_MAX_BYTES) throw new Error('Pictures must be under 10 MB.');
  const original = await readAsDataUrl(file);
  const image = await loadImage(original);
  const scale = Math.min(1, MESSAGE_MAX_SIDE / Math.max(image.width, image.height));
  if (scale === 1 && original.length <= MESSAGE_MAX_LENGTH) return original;

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.7, 0.55, 0.4]) {
    const resized = canvas.toDataURL('image/jpeg', quality);
    if (resized.length <= MESSAGE_MAX_LENGTH) return resized;
  }
  throw new Error('This picture is too large to send. Try a smaller one.');
}
