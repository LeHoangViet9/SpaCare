export function platformClientError(error:unknown){
  if(error instanceof TypeError)return 'Không kết nối được máy chủ. Kiểm tra kết nối và thử lại.';
  if(error instanceof SyntaxError)return 'Máy chủ trả về phản hồi không hợp lệ. Hãy thử lại.';
  return error instanceof Error?error.message:'Không xử lý được yêu cầu. Hãy thử lại.';
}
