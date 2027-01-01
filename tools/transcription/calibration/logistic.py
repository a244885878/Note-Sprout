"""训练折内标准化的带截距二分类器。输出回到原始单位，首项为截距。"""

import numpy as np
from scipy.optimize import minimize
from scipy.special import expit


def samples(stream, args):
    """调用方知道本折字节数。读取足量即返回，不依赖进程退出或管道关闭。"""
    if not args:
        return np.frombuffer(stream.read(), dtype="<f4")
    if len(args) != 1 or not args[0].isdecimal():
        raise ValueError("训练数据长度参数无效")
    size = int(args[0])
    if not size or size % 4:
        raise ValueError("训练数据没有对齐到浮点数")
    data = stream.read(size)
    if len(data) != size:
        raise ValueError("训练数据不完整")
    return np.frombuffer(data, dtype="<f4")


def estimate(features, labels, penalty):
    x = np.asarray(features, dtype=np.float64)
    y = np.asarray(labels, dtype=np.float64)
    if (x.ndim != 2 or not x.shape[1] or y.shape != (len(x),)
            or not np.isfinite(x).all() or not np.isfinite(penalty) or penalty <= 0
            or not np.array_equal(np.unique(y), [-1., 1.])):
        raise ValueError("校准数据缺少正反例、形状不一致或数值无效")
    mean, sigma = x.mean(axis=0), x.std(axis=0)
    sigma[sigma < 1e-6] = 1
    x = np.column_stack(((x - mean) / sigma, np.ones(len(x))))
    x *= y[:, None]

    def objective(theta):
        score = x @ theta
        cost = np.logaddexp(0, -score).sum() + penalty * (theta[:-1] @ theta[:-1]) / 2
        grad = -x.T @ expit(-score)
        grad[:-1] += penalty * theta[:-1]
        return cost / len(x), grad / len(x)

    result = minimize(objective, np.zeros(x.shape[1]), jac=True, method="L-BFGS-B",
                      options={"gtol": 1e-10, "ftol": 1e-14})
    if not result.success or not np.isfinite(result.x).all():
        raise ValueError("校准未收敛")
    slopes = result.x[:-1] / sigma
    return np.r_[result.x[-1] - mean @ slopes, slopes]
